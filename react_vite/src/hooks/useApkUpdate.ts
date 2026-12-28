/**
 * useApkUpdate
 *
 * Update checking for the Android build, which the web mechanism cannot do.
 *
 * useAppUpdate works by polling /version.json and reloading. Inside the APK the
 * origin is https://localhost and Capacitor serves it from the packaged assets,
 * so that file is the one built into the running APK and always matches — and
 * even if it did not, reloading re-reads the same bundled files. A packaged app
 * only changes when a new APK is installed.
 *
 * So this compares the app's own versionName against the newest GitHub release,
 * has the native AppUpdate plugin fetch and verify the APK in the background,
 * and then offers it. Android still asks the user to confirm the install.
 *
 * TV boxes are the reason this matters. Nobody browses to a wall-mounted
 * display, so without a prompt it sits on whatever build was sideloaded onto it
 * indefinitely. For the same reason the checks run for as long as the app does
 * (startApkUpdateChecks, from App), not only while the settings tab is open.
 */
import { create } from 'zustand';

const REPO = 'onestorefoundations-wq/azan-times';
const RELEASES_API = `https://api.github.com/repos/${REPO}/releases/latest`;
const RELEASES_PAGE = `https://github.com/${REPO}/releases/latest`;

/** Six hours: a display is never in a hurry, and the API is rate-limited per IP. */
const POLL_MS = 6 * 60 * 60 * 1000;

export type ApkUpdateState =
  /** Web build — there is no APK to update. */
  | 'unsupported'
  | 'idle'
  | 'checking'
  | 'current'
  /** Newer release exists but is not on this device; the link is the way in. */
  | 'available'
  | 'downloading'
  /** Downloaded and verified; install() opens Android's installer. */
  | 'ready'
  | 'offline'
  | 'error';

export interface ApkUpdate {
  state: ApkUpdateState;
  /** versionName of the running APK, null on the web. */
  running: string | null;
  /** Tag of the newest release, once known. */
  latest: string | null;
  /** Direct APK link when the release has one, else the releases page. */
  url: string;
  /** Why the last install attempt did not open the installer, if it did not. */
  installError: string | null;
  check: () => Promise<void>;
  install: () => Promise<void>;
}

interface AppUpdatePlugin {
  download(options: { url: string; version: string }): Promise<void>;
  install(): Promise<{ needsPermission: boolean }>;
}

const plugin = (): AppUpdatePlugin | null => {
  const cap = (window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean; Plugins?: Record<string, unknown> };
  }).Capacitor;
  if (!cap?.isNativePlatform?.()) return null;
  return (cap.Plugins?.AppUpdate as AppUpdatePlugin) ?? null;
};

/**
 * Compares dotted numeric versions, ignoring a leading "v" and any suffix.
 * String comparison would rank 1.0.10 below 1.0.9, which is exactly the point
 * at which a release stops reaching anyone.
 */
export function isNewerVersion(latest: string, running: string): boolean {
  const parts = (v: string) =>
    v
      .replace(/^v/i, '')
      .split(/[.\-+]/)
      .map((n) => {
        const parsed = parseInt(n, 10);
        return Number.isNaN(parsed) ? 0 : parsed;
      });

  const a = parts(latest);
  const b = parts(running);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return false;
}

export const useApkUpdate = create<ApkUpdate>((set, get) => {
  const running = __NATIVE_VERSION__;
  let busy = false;

  const runCheck = async (): Promise<void> => {
    // A verified download stays on offer whatever this check finds; only a
    // newer release replaces it.
    const had = get();
    const ready = had.state === 'ready';
    if (!navigator.onLine) {
      if (!ready) set({ state: 'offline' });
      return;
    }
    if (!ready) set({ state: 'checking' });

    let tag: string | null;
    let apkUrl: string | undefined;
    try {
      const res = await fetch(RELEASES_API, {
        headers: { Accept: 'application/vnd.github+json' },
        cache: 'no-store',
        // The WebView on cheap TV boxes predates AbortSignal altogether.
        signal: typeof AbortSignal === 'undefined' ? undefined : AbortSignal.timeout?.(10000),
      });
      // An unauthenticated GitHub API call is rate-limited per IP, and a
      // display behind a shared connection can be refused through no fault of
      // its own. That is not an error worth alarming anyone about.
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        tag_name?: string;
        assets?: { name: string; browser_download_url: string }[];
      };
      tag = data.tag_name ?? null;
      apkUrl = (data.assets ?? []).find((a) => a.name.toLowerCase().endsWith('.apk'))
        ?.browser_download_url;
    } catch {
      if (!ready) set({ state: 'error' });
      return;
    }

    if (ready && had.latest === tag) return;
    set({ latest: tag, url: apkUrl ?? RELEASES_PAGE, installError: null });
    if (!running || !tag || !isNewerVersion(tag, running)) {
      set({ state: 'current' });
      return;
    }

    const native = plugin();
    if (!native || !apkUrl) {
      set({ state: 'available' });
      return;
    }
    set({ state: 'downloading' });
    try {
      await native.download({ url: apkUrl, version: tag.replace(/^v/i, '') });
      set({ state: 'ready' });
    } catch (e) {
      // The next check tries again; until then the manual link still works.
      console.warn('[Update] download failed', e);
      set({ state: 'available' });
    }
  };

  return {
    state: running ? 'idle' : 'unsupported',
    running,
    latest: null,
    url: RELEASES_PAGE,
    installError: null,

    async check() {
      if (!running || busy) return;
      busy = true;
      try {
        await runCheck();
      } finally {
        busy = false;
      }
    },

    async install() {
      const native = plugin();
      if (!native || get().state !== 'ready') return;
      set({ installError: null });
      try {
        await native.install();
      } catch (e) {
        set({ installError: (e as Error)?.message || 'Could not open the installer' });
      }
    },
  };
});

/** Checks now, every six hours, and whenever the network returns. */
export function startApkUpdateChecks(): () => void {
  if (!__NATIVE_VERSION__) return () => undefined;
  const check = () => void useApkUpdate.getState().check();
  check();
  const timer = setInterval(check, POLL_MS);
  window.addEventListener('online', check);
  return () => {
    clearInterval(timer);
    window.removeEventListener('online', check);
  };
}
