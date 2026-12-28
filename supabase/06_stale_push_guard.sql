-- ============================================================================
-- 06_stale_push_guard.sql
--
-- Lets a caller say which section versions its edit was based on, and has
-- push_config_sections refuse the push if any of those sections has moved
-- since.
--
-- Why: the superadmin portal loads the row once and edits a copy. It already
-- re-reads section_versions before saving, but a screen can still push in the
-- gap between that read and the save, and the portal's older copy would then
-- overwrite it. Checking under the row lock taken here closes that gap.
--
-- The new argument defaults to NULL, which skips the check, so every client
-- that calls with three arguments (shipped APKs, increment_and_push_config)
-- behaves exactly as before.
--
-- A rejected push raises SQLSTATE P0001 with a message starting
-- 'stale_sections:' followed by the comma-separated section names.
--
-- Idempotent: safe to re-run. Run after 05_supabase_auth.sql.
-- ============================================================================

BEGIN;

DROP FUNCTION IF EXISTS push_config_sections(UUID, JSONB, TEXT);

CREATE OR REPLACE FUNCTION push_config_sections(
  p_tenant_id         UUID,
  p_sections          JSONB,
  p_device_id         TEXT,
  p_expected_versions JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER          -- deliberate: RLS from 02_security_hardening.sql applies
SET search_path = public
AS $fn$
DECLARE
  v_clean       JSONB := strip_device_local_keys(p_sections);
  v_existing    mosque_configs%ROWTYPE;
  v_versions    JSONB;
  v_merged      JSONB;
  v_next        INTEGER;
  v_key         TEXT;
  v_stale       TEXT[] := '{}';
BEGIN
  IF v_clean IS NULL OR v_clean = '{}'::jsonb THEN
    RAISE EXCEPTION 'push_config_sections called with no sections';
  END IF;

  SELECT * INTO v_existing FROM mosque_configs WHERE tenant_id = p_tenant_id FOR UPDATE;

  IF NOT FOUND THEN
    v_next := 1;
    v_versions := '{}'::jsonb;
    FOR v_key IN SELECT jsonb_object_keys(v_clean) LOOP
      v_versions := jsonb_set(v_versions, ARRAY[v_key], to_jsonb(v_next));
    END LOOP;

    INSERT INTO mosque_configs (tenant_id, config_version, config_json, section_versions, updated_at, updated_by)
    VALUES (p_tenant_id, v_next, v_clean, v_versions, NOW(), p_device_id);

    RETURN jsonb_build_object(
      'config_version', v_next,
      'section_versions', v_versions,
      'config_json', v_clean
    );
  END IF;

  v_next := v_existing.config_version + 1;
  v_versions := coalesce(v_existing.section_versions, '{}'::jsonb);
  v_merged := coalesce(v_existing.config_json, '{}'::jsonb);

  -- Checked under the row lock above, so no other push can land between the
  -- check and the write. Only sections both pushed and named in the map count.
  IF p_expected_versions IS NOT NULL THEN
    FOR v_key IN SELECT jsonb_object_keys(v_clean) LOOP
      IF p_expected_versions ? v_key
         AND coalesce((v_versions ->> v_key)::integer, 0)
             <> coalesce((p_expected_versions ->> v_key)::integer, 0) THEN
        v_stale := v_stale || v_key;
      END IF;
    END LOOP;
    IF array_length(v_stale, 1) > 0 THEN
      RAISE EXCEPTION 'stale_sections:%', array_to_string(v_stale, ',');
    END IF;
  END IF;

  -- Shallow-merge each section rather than replacing it. The Flutter client
  -- carries display_settings keys the React client has no field for
  -- (ticker_bg_color, tv_background_color, theme_id); a replace would let
  -- whichever client pushed last silently drop the other's settings.
  FOR v_key IN SELECT jsonb_object_keys(v_clean) LOOP
    IF jsonb_typeof(v_merged -> v_key) = 'object'
       AND jsonb_typeof(v_clean -> v_key) = 'object' THEN
      v_merged := jsonb_set(v_merged, ARRAY[v_key], (v_merged -> v_key) || (v_clean -> v_key));
    ELSE
      v_merged := jsonb_set(v_merged, ARRAY[v_key], v_clean -> v_key, true);
    END IF;
  END LOOP;

  -- Only the sections in this push advance; the rest keep the version they had.
  FOR v_key IN SELECT jsonb_object_keys(v_clean) LOOP
    v_versions := jsonb_set(v_versions, ARRAY[v_key], to_jsonb(v_next));
  END LOOP;

  UPDATE mosque_configs
     SET config_version   = v_next,
         config_json      = v_merged,
         section_versions = v_versions,
         updated_at       = NOW(),
         updated_by       = p_device_id
   WHERE tenant_id = p_tenant_id;

  RETURN jsonb_build_object(
    'config_version', v_next,
    'section_versions', v_versions,
    'config_json', v_merged
  );
END;
$fn$;

REVOKE ALL ON FUNCTION push_config_sections(UUID, JSONB, TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION push_config_sections(UUID, JSONB, TEXT, JSONB) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
