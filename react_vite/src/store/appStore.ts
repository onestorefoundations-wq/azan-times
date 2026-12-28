/**
 * appStore.ts
 * Central app state. Mirrors flutter_app/lib/providers/app_provider.dart.
 *
 * Holds AppConfig, computed prayers, the prayer state machine, the display
 * state, sync status and media. Runs a 1-second tick driving alert transitions
 * + audio, and a slideshow cycle timer (TV phase → slideshow phase → repeat).
 *
 * Timers and per-prayer dedup flags live as module-level refs (not store state)
 * so they don't trigger re-renders — same pattern as the Dart provider's
 * private fields.
 */

import { create } from 'zustand';
import {
  AppConfig,
  changedSections,
  defaultAppConfig,
  imagesForOrientation,
  isLinked,
  SlideAsset,
  slideshowRunTotalSecs,
  tvScreenTotalSecs,
} from '../core/appConfig';
import {
  PrayerConfig,
  PrayerState,
  calculatePrayers,
  getCurrentPrayerState,
  getNextPrayer,
} from '../core/prayerEngine';
import {
  MediaFile,
  isBackground,
  isSlide,
  isLandscapeSlide,
  isPortraitSlide,
} from '../core/mediaFile';
import { StorageService } from '../core/storageService';
import { AudioService } from '../core/audioService';
import { syncNativeAlarms } from '../core/nativeAlarms';
import { SupabaseSync, SyncStatus } from '../core/supabaseSync';
import { MediaLibraryService } from '../core/mediaLibraryService';
import { MediaCache } from '../core/mediaCache';
import { withTimeout } from '../core/withTimeout';
import { PendingUploads, PendingEntry, mimeFromFilename } from '../core/pendingUploads';
import { DeviceService } from '../core/deviceService';
import { applyThemeId } from '../theme';
import type { RealtimeChannel } from '@supabase/supabase-js';

export type DisplayState = 'normal' | 'adhanAlert' | 'iqamahAlert' | 'slideshow';
export type { SyncStatus };

export interface AppState {
  config: AppConfig;
  prayers: PrayerConfig[];
  prayerState: PrayerState;
  activePrayer: PrayerConfig | null;
  nextPrayer: PrayerConfig | null;
  displayState: DisplayState;
  isLoaded: boolean;
  syncStatus: SyncStatus;

  // Media (populated in Phase 5)
  mediaFiles: MediaFile[]; // cloud-synced
  pendingUploads: MediaFile[]; // local, not yet uploaded
  localCacheIndex: Record<string, string>; // mediaId → blob URL of the stored copy
  isUploadingPending: boolean;

  // Actions
  init: () => Promise<void>;
  loadConfig: () => void;
  saveConfig: (config: AppConfig) => Promise<void>;
  dismissAlert: () => void;
  setSyncStatus: (status: SyncStatus) => void;
  startSyncIfLinked: () => Promise<void>;
  onAccountChanged: () => Promise<void>;

  // Media
  refreshMediaLibrary: () => Promise<void>;
  importLocalFiles: (category: string, files: FileList | File[]) => Promise<void>;
  setPendingFileAsBackground: (localId: string) => Promise<void>;
  deletePendingFile: (localId: string) => Promise<void>;
  isFileLocal: (fileId: string) => boolean;
}

// ── Module-level (non-reactive) state ──────────────────────────
let tickTimer: ReturnType<typeof setInterval> | null = null;
let midnightTimer: ReturnType<typeof setTimeout> | null = null;
let slideshowTimer: ReturnType<typeof setTimeout> | null = null;
let lastAlertedAdhan: string | null = null;
let lastAlertedIqamah: string | null = null;
// False until the first tick with prayer times has run. That tick only records
// which window the app happened to open inside; it never plays. See tick().
let alertsPrimed = false;
let alertTimeout: number | null = null; // epoch ms
// Identifies the alert currently on screen, so a late audio-finished callback
// from the adhan cannot dismiss the iqamah alert that replaced it.
let alertGeneration = 0;
let inSlideshowPhase = false;
let mediaChannel: RealtimeChannel | null = null;
let mediaPollTimer: ReturnType<typeof setTimeout> | null = null;
let mediaPollRound = 0;
let mediaFetchSeq = 0;
let mediaCaching: Promise<void> | null = null;
let mediaListFailing = false;
let uploadingPending = false;

const MEDIA_SNAPSHOT_KEY = 'media_library_snapshot';

/** Matches the config sync interval in supabaseSync.startSync. */
const MEDIA_POLL_MS = 5 * 60_000;

/** How soon to try again after the media list or a download failed. */
const MEDIA_RETRY_MS = 30_000;
let mediaDownloadRetryMs = MEDIA_RETRY_MS;

/** A request on a dead link can hang for minutes; stop waiting well before. */
const MEDIA_LIST_TIMEOUT_MS = 30_000;

/** Convert a stored pending entry to a MediaFile with a displayable blob URL. */
function pendingToMediaFile(e: PendingEntry): MediaFile {
  return {
    id: e.localId,
    tenantId: e.tenantId,
    filename: e.filename,
    url: URL.createObjectURL(e.blob),
    fileSizeBytes: e.fileSize,
    mimeType: e.mimeType,
    category: e.category,
    isActiveBackground: e.isActive,
    displayOrder: 0,
    isDeleted: false,
    uploadedAt: new Date(e.createdAt),
    uploadedByDevice: e.deviceId,
    metadata: {},
    isPendingUpload: true,
    localFilePath: URL.createObjectURL(e.blob),
  };
}

// ── Pure selectors (used by components and the cycle logic) ────

export const hasSlidesAvailable = (s: Pick<AppState, 'config' | 'mediaFiles' | 'pendingUploads'>): boolean => {
  const hasMediaSlides = s.mediaFiles.some((f) => !f.isDeleted && isSlide(f));
  const hasPendingSlides = s.pendingUploads.some((f) => isSlide(f));
  const ss = s.config.slideshow;
  return (
    hasMediaSlides ||
    hasPendingSlides ||
    ss.images.length > 0 ||
    ss.landscapeImages.length > 0 ||
    ss.portraitImages.length > 0
  );
};

export const slidesForOrientation = (
  s: Pick<AppState, 'config' | 'mediaFiles' | 'pendingUploads' | 'localCacheIndex'>,
  isPortrait: boolean,
): SlideAsset[] => {
  const cloudSlides = s.mediaFiles
    .filter((f) => !f.isDeleted && (isPortrait ? isPortraitSlide(f) : isLandscapeSlide(f)))
    .sort((a, b) => a.displayOrder - b.displayOrder);
  const pendingSlides = s.pendingUploads.filter((f) =>
    isPortrait ? isPortraitSlide(f) : isLandscapeSlide(f),
  );

  const all: SlideAsset[] = [
    ...cloudSlides.map((f) => ({
      id: f.id,
      filename: f.filename,
      localPath: s.localCacheIndex[f.id] ?? f.url,
      uploadedAt: f.uploadedAt.getTime(),
    })),
    ...pendingSlides.map((f) => ({
      id: f.id,
      filename: f.filename,
      localPath: f.localFilePath ?? f.url,
      uploadedAt: f.uploadedAt.getTime(),
    })),
  ];

  if (all.length) return all;
  return imagesForOrientation(s.config.slideshow, isPortrait);
};

export const activeBgUrlForOrientation = (
  s: Pick<AppState, 'config' | 'mediaFiles' | 'pendingUploads' | 'localCacheIndex'>,
  isPortrait: boolean,
): string | null => {
  const specificCat = isPortrait ? 'background_portrait' : 'background_landscape';

  const pendingSpecific = s.pendingUploads.find(
    (f) => f.category === specificCat && f.isActiveBackground,
  );
  if (pendingSpecific) return pendingSpecific.localFilePath ?? pendingSpecific.url;

  const specific = s.mediaFiles.find(
    (f) => f.category === specificCat && f.isActiveBackground && !f.isDeleted,
  );
  if (specific) return s.localCacheIndex[specific.id] ?? specific.url;

  const pendingAny = s.pendingUploads.find(
    (f) => f.category === 'background' && f.isActiveBackground,
  );
  if (pendingAny) return pendingAny.localFilePath ?? pendingAny.url;

  const any = s.mediaFiles.find(
    (f) => f.category === 'background' && f.isActiveBackground && !f.isDeleted,
  );
  if (any) return s.localCacheIndex[any.id] ?? any.url;

  const legacy = s.config.meta.customBackgroundPath;
  if (legacy && (legacy.startsWith('http') || legacy.startsWith('data:'))) return legacy;
  return null;
};

/** All media files: cloud + locally-imported pending uploads. */
export const allMediaFiles = (s: Pick<AppState, 'mediaFiles' | 'pendingUploads'>): MediaFile[] => [
  ...s.mediaFiles,
  ...s.pendingUploads,
];

// ── Store ──────────────────────────────────────────────────────

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export const useAppStore = create<AppState>((set, get, api) => {
  const slideshowEnabled = (): boolean =>
    get().config.slideshow.enabled &&
    hasSlidesAvailable(get());

  /**
   * Clears the alert overlay raised as [generation], if it is still the one
   * showing. Called when the alert audio finishes so the screen returns to the
   * times as soon as the adhan ends, rather than sitting on the overlay for the
   * full fallback timeout.
   */
  const endAlert = (generation: number): void => {
    if (generation !== alertGeneration) return;
    alertTimeout = null;
    const ds = get().displayState;
    if (ds !== 'adhanAlert' && ds !== 'iqamahAlert') return;
    set({ displayState: inSlideshowPhase && slideshowEnabled() ? 'slideshow' : 'normal' });
  };

  const isAlertActive = (): boolean =>
    alertTimeout != null ||
    get().displayState === 'adhanAlert' ||
    get().displayState === 'iqamahAlert';

  const scheduleTvPhase = (): void => {
    inSlideshowPhase = false;
    const tvSecs = clamp(tvScreenTotalSecs(get().config.slideshow), 5, 7200);
    slideshowTimer = setTimeout(() => {
      if (!isAlertActive()) {
        inSlideshowPhase = true;
        set({ displayState: 'slideshow' });
      }
      scheduleSlideshowPhase();
    }, tvSecs * 1000);
  };

  const scheduleSlideshowPhase = (): void => {
    inSlideshowPhase = true;
    const runSecs = clamp(slideshowRunTotalSecs(get().config.slideshow), 5, 3600);
    slideshowTimer = setTimeout(() => {
      inSlideshowPhase = false;
      if (!isAlertActive()) set({ displayState: 'normal' });
      scheduleTvPhase();
    }, runSecs * 1000);
  };

  const restartSlideshowCycle = (): void => {
    if (slideshowTimer) clearTimeout(slideshowTimer);
    slideshowTimer = null;
    inSlideshowPhase = false;
    if (!slideshowEnabled()) {
      if (get().displayState === 'slideshow') set({ displayState: 'normal' });
      return;
    }
    scheduleTvPhase();
  };

  // The config loads before the slides do, so the check above finds none at
  // startup and leaves the cycle off. Without this nothing looked again, and
  // the slideshow stayed off until someone happened to change a setting.
  api.subscribe((now, before) => {
    if (now.mediaFiles === before.mediaFiles && now.pendingUploads === before.pendingUploads) return;
    if (slideshowEnabled() !== (slideshowTimer !== null)) restartSlideshowCycle();
  });

  const recalc = (): void => {
    set({ prayers: calculatePrayers(get().config) });
    tick();
  };

  const tick = (): void => {
    const { prayers, config } = get();
    if (prayers.length === 0) return;

    const ss = config.slideshow;
    const { state, prayer } = getCurrentPrayerState(
      prayers,
      ss.pauseBeforeAdhanMins,
      ss.pauseAfterIqamahMins,
      config,
    );
    // config lets this roll over to tomorrow's Fajr after the last adhan,
    // instead of reporting no next prayer for the rest of the night.
    const next = getNextPrayer(prayers, config);

    let displayState = get().displayState;

    /**
     * A launch that lands in the middle of an alert window is not an alert.
     *
     * The dedupe keys start null, so the first tick after a fresh install or a
     * reload saw state 'adhanTime'/'iqamahCountdown' as a transition it had not
     * announced yet and played the full adhan -- for a prayer whose call went
     * out minutes ago. Priming the keys on that first tick makes the app fire
     * only on windows it actually watches open. Opening a second before adhan
     * still rings: that tick primes on 'preAdhan' and the next one transitions.
     */
    if (!alertsPrimed) {
      alertsPrimed = true;
      if (prayer) {
        if (state === 'adhanTime' || state === 'iqamahCountdown') lastAlertedAdhan = prayer.key;
        if (state === 'iqamahCountdown') lastAlertedIqamah = prayer.key;
      }
    }

    // The timeouts below are a fallback for a screen whose audio is off or
    // still blocked by the autoplay policy: when the file does play, endAlert
    // clears the overlay the moment the last repeat finishes.
    const repeats = config.features.audioRepeatCount;

    if (state === 'adhanTime' && prayer && lastAlertedAdhan !== prayer.key) {
      lastAlertedAdhan = prayer.key;
      const generation = ++alertGeneration;
      void AudioService.playAlert(config.features.adhanAudio, repeats, () => endAlert(generation));
      if (displayState !== 'adhanAlert') {
        displayState = 'adhanAlert';
        alertTimeout = Date.now() + 5 * 60_000;
      }
    }
    if (state === 'iqamahCountdown' && prayer && lastAlertedIqamah !== prayer.key) {
      lastAlertedIqamah = prayer.key;
      const generation = ++alertGeneration;
      void AudioService.playAlert(config.features.iqamahAudio, repeats, () => endAlert(generation));
      if (displayState !== 'iqamahAlert') {
        displayState = 'iqamahAlert';
        alertTimeout = Date.now() + 2 * 60_000;
      }
    }

    const alertIsActive = state === 'adhanTime' || state === 'iqamahCountdown';
    const activePrayer = alertIsActive && prayer?.key !== next?.key ? prayer : null;

    // Auto-dismiss alert overlay after timeout.
    if (alertTimeout != null && Date.now() > alertTimeout) {
      alertTimeout = null;
      displayState = inSlideshowPhase && slideshowEnabled() ? 'slideshow' : 'normal';
    }

    set({ prayerState: state, activePrayer, nextPrayer: next, displayState });
  };

  const scheduleMidnight = (): void => {
    if (midnightTimer) clearTimeout(midnightTimer);
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    midnightTimer = setTimeout(() => {
      recalc();
      // The alarm horizon is two days, so it has to be refilled once a day or
      // it drains and the backstop silently stops covering.
      void syncNativeAlarms(get().config, get().config.features.audioAlertsEnabled);
      scheduleMidnight();
    }, midnight.getTime() - now.getTime());
  };

  const applyConfigSideEffects = (): void => {
    recalc();
    const { features, meta } = get().config;
    // Covers a cloud pull too: a realtime UPDATE lands in loadConfig, so a theme
    // picked on the phone repaints every linked screen without a reload.
    applyThemeId(meta.displayThemeId);
    AudioService.setEnabled(features.audioAlertsEnabled);
    // Hand the same alert times to the OS. On native the WebView's tick stops
    // when the app is backgrounded; the alarm keeps the adhan on time. No-op in
    // a browser.
    void syncNativeAlarms(get().config, features.audioAlertsEnabled);
    restartSlideshowCycle();
  };

  const missingMedia = (): MediaFile[] =>
    get().mediaFiles.filter((f) => f.url.startsWith('http') && !get().localCacheIndex[f.id]);

  /** Shows [files], from their stored copies where there are any. */
  const applyMedia = async (files: MediaFile[]): Promise<void> => {
    const index: Record<string, string> = {};
    for (const f of files) {
      const local = await MediaCache.localUrl(f.url);
      if (local) index[f.id] = local;
    }
    // A download may have finished while the copies were being looked up.
    const current = get().localCacheIndex;
    for (const f of files) if (!index[f.id] && current[f.id]) index[f.id] = current[f.id];
    set({ mediaFiles: files, localCacheIndex: index });
  };

  /**
   * Puts the last known library on screen from disk. Runs before any network
   * call: a TV that boots with no internet must not wait on a sync attempt to
   * time out before it can show slides it already has.
   */
  const restoreMedia = async (): Promise<void> => {
    const tenantId = get().config.profile.tenantId;
    try {
      const list = JSON.parse(localStorage.getItem(MEDIA_SNAPSHOT_KEY) ?? '[]') as MediaFile[];
      const mine = list.filter((f) => f.tenantId === tenantId);
      if (mine.length) await applyMedia(mine.map((f) => ({ ...f, uploadedAt: new Date(f.uploadedAt) })));
    } catch {
      /* unreadable snapshot -- the next successful fetch replaces it */
    }
  };

  /** Fetches the library list. False if it could not be fetched. */
  const refreshMediaList = async (): Promise<boolean> => {
    const tenantId = get().config.profile.tenantId;
    if (!tenantId) return true;
    const seq = ++mediaFetchSeq;
    try {
      const fresh = await withTimeout(MediaLibraryService.fetchFiles(tenantId), MEDIA_LIST_TIMEOUT_MS);
      // A later fetch has started, or the account changed: this list is old.
      if (seq !== mediaFetchSeq || get().config.profile.tenantId !== tenantId) return true;
      await applyMedia(fresh);
      if (seq !== mediaFetchSeq) return true;
      localStorage.setItem(MEDIA_SNAPSHOT_KEY, JSON.stringify(fresh));
      await MediaCache.prune(fresh.map((f) => f.url));
      return true;
    } catch (e) {
      // Offline: whatever is on screen is the last known list. Keep it.
      console.warn('[Media] list refresh failed', e);
      return false;
    }
  };

  /** Stores every slide and background that has no local copy yet. */
  const cacheMissingMedia = (): Promise<void> => {
    if (mediaCaching) return mediaCaching;
    const run = async (): Promise<void> => {
      const tried = new Set<string>();
      for (;;) {
        // Re-read each time round, so files added mid-run are picked up too.
        const next = missingMedia().find((f) => !tried.has(f.id));
        if (!next) return;
        tried.add(next.id);
        try {
          const local = await MediaCache.download(next.url);
          if (get().mediaFiles.some((f) => f.id === next.id)) {
            set({ localCacheIndex: { ...get().localCacheIndex, [next.id]: local } });
          }
        } catch (e) {
          console.warn('[Media] download failed', next.filename, e);
        }
      }
    };
    mediaCaching = run().finally(() => {
      mediaCaching = null;
    });
    return mediaCaching;
  };

  /**
   * One round of media sync, which then schedules the next. These displays are
   * often online for only a few minutes at a time, so a failed round comes back
   * quickly instead of waiting out the normal interval.
   */
  const pollMedia = async (): Promise<void> => {
    if (mediaPollTimer) clearTimeout(mediaPollTimer);
    const round = ++mediaPollRound;
    const listed = await refreshMediaList();
    if (listed) {
      // The network came back without an 'online' event (the router was up all
      // along, its internet was not), so nothing else knows to sync yet.
      if (mediaListFailing) void SupabaseSync.syncNow();
      if (get().pendingUploads.length > 0) void tryAutoUploadPending();
      await cacheMissingMedia();
    }
    mediaListFailing = !listed;
    if (round !== mediaPollRound) return; // superseded, or sync was stopped

    let delay = MEDIA_POLL_MS;
    if (!listed) delay = MEDIA_RETRY_MS;
    else if (missingMedia().length > 0) {
      // Back off, so a file that can never be stored is not fetched forever.
      delay = mediaDownloadRetryMs;
      mediaDownloadRetryMs = Math.min(mediaDownloadRetryMs * 2, MEDIA_POLL_MS);
    } else mediaDownloadRetryMs = MEDIA_RETRY_MS;
    mediaPollTimer = setTimeout(() => void pollMedia(), delay);
  };

  // Upload queued device imports to the PHP server + media_library.
  const tryAutoUploadPending = async (): Promise<void> => {
    if (uploadingPending) return;
    const tenantId = get().config.profile.tenantId;
    if (!tenantId || get().pendingUploads.length === 0) return;
    uploadingPending = true;
    set({ isUploadingPending: true });
    const entries = await PendingUploads.loadAll();
    for (const pending of entries) {
      try {
        const uploaded = await MediaLibraryService.uploadFile({
          tenantId,
          blob: pending.blob,
          filename: pending.filename,
          category: pending.category,
          deviceId: pending.deviceId,
        });
        if (pending.isActive && isBackground(uploaded)) {
          await MediaLibraryService.setActiveBackground(tenantId, uploaded.id);
        }
        await PendingUploads.remove(pending.localId);
        set({ pendingUploads: get().pendingUploads.filter((f) => f.id !== pending.localId) });
      } catch (e) {
        console.warn('[Store] pending upload failed', pending.filename, e);
      }
    }
    uploadingPending = false;
    set({ isUploadingPending: false });
    await get().refreshMediaLibrary();
  };

  const loadPendingUploads = async (): Promise<void> => {
    const entries = await PendingUploads.loadAll();
    if (entries.length) set({ pendingUploads: entries.map(pendingToMediaFile) });
  };

  const subscribeMedia = (): void => {
    const tenantId = get().config.profile.tenantId;
    if (!tenantId) return;
    if (mediaChannel) void mediaChannel.unsubscribe();
    mediaChannel = MediaLibraryService.subscribeToLibrary(tenantId, () => void pollMedia());

    // Realtime was the only thing that ever brought a new slide to a second
    // screen: syncNow polls mosque_configs, but slides live in media_library,
    // and refreshMediaLibrary ran only at startup and when a config section
    // moved. Adding a slide changes neither, so if the socket delivered
    // nothing the other display stayed blank until it was restarted.
    // pollMedia also runs on a timer, so realtime is an optimisation rather
    // than the only path.
  };

  return {
    config: defaultAppConfig(),
    prayers: [],
    prayerState: 'idle',
    activePrayer: null,
    nextPrayer: null,
    displayState: 'normal',
    isLoaded: false,
    syncStatus: 'localOnly',
    mediaFiles: [],
    pendingUploads: [],
    localCacheIndex: {},
    isUploadingPending: false,

    async init() {
      get().loadConfig();
      if (tickTimer) clearInterval(tickTimer);
      tickTimer = setInterval(tick, 1000);
      scheduleMidnight();
      await loadPendingUploads();
      window.addEventListener('online', () => {
        void tryAutoUploadPending();
        // Fetch new slides the moment there is a connection: it may not last
        // until the next poll.
        if (isLinked(get().config)) {
          mediaDownloadRetryMs = MEDIA_RETRY_MS;
          void pollMedia();
        }
      });
      await get().startSyncIfLinked();
      // Re-establish realtime + pull on tab resume (mirrors didChangeAppLifecycleState).
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && isLinked(get().config)) {
          void SupabaseSync.resubscribeIfNeeded();
          // resubscribeIfNeeded only re-establishes the config channel and
          // pulls mosque_configs; slides live in media_library and would
          // otherwise wait for the next poll.
          void get().refreshMediaLibrary();
        }
      });
    },

    async startSyncIfLinked() {
      if (!isLinked(get().config)) {
        set({ syncStatus: 'localOnly' });
        return;
      }
      await restoreMedia();
      // Slides do not depend on the settings sync, so they do not wait for it.
      void pollMedia();
      await SupabaseSync.startSync({
        onStatusChange: (s) => set({ syncStatus: s }),
        onConfigUpdated: () => {
          get().loadConfig();
          void get().refreshMediaLibrary();
        },
      });
      subscribeMedia();
      void tryAutoUploadPending();
    },

    async onAccountChanged() {
      get().loadConfig();
      await SupabaseSync.stopSync();
      if (mediaChannel) {
        void mediaChannel.unsubscribe();
        mediaChannel = null;
      }
      if (mediaPollTimer) {
        clearTimeout(mediaPollTimer);
        mediaPollTimer = null;
      }
      mediaPollRound += 1; // a round still in flight must not reschedule itself
      mediaFetchSeq += 1;
      set({ mediaFiles: [], localCacheIndex: {} });
      await get().startSyncIfLinked();
    },

    async refreshMediaLibrary() {
      await refreshMediaList();
      void cacheMissingMedia();
    },

    async importLocalFiles(category, files) {
      const tenantId = get().config.profile.tenantId ?? '';
      const deviceId = get().config.meta.deviceId ?? DeviceService.getDeviceId();
      const added: MediaFile[] = [];
      for (const file of Array.from(files)) {
        const localId = PendingUploads.newLocalId();
        const entry: PendingEntry = {
          localId,
          tenantId,
          blob: file,
          filename: file.name,
          category,
          fileSize: file.size,
          mimeType: mimeFromFilename(file.name),
          isActive: false,
          deviceId,
          createdAt: Date.now(),
        };
        await PendingUploads.add(entry);
        added.push(pendingToMediaFile(entry));
      }
      set({ pendingUploads: [...get().pendingUploads, ...added] });
      void tryAutoUploadPending();
    },

    async setPendingFileAsBackground(localId) {
      for (const p of get().pendingUploads) {
        if (isBackground(p) && p.isActiveBackground) await PendingUploads.update(p.id, { isActive: false });
      }
      await PendingUploads.update(localId, { isActive: true });
      const entries = await PendingUploads.loadAll();
      set({ pendingUploads: entries.map(pendingToMediaFile) });
    },

    async deletePendingFile(localId) {
      await PendingUploads.remove(localId);
      set({ pendingUploads: get().pendingUploads.filter((f) => f.id !== localId) });
    },

    isFileLocal(fileId) {
      return fileId in get().localCacheIndex || get().pendingUploads.some((f) => f.id === fileId);
    },

    loadConfig() {
      const config = StorageService.loadConfig();
      set({ config, isLoaded: true });
      applyConfigSideEffects();
    },

    async saveConfig(config: AppConfig) {
      // Diff against what is on disk before overwriting it, so the push carries
      // only the sections this edit actually touched. Two devices editing
      // different sections then never overwrite each other.
      const previous = StorageService.loadConfig();
      const dirty = changedSections(previous, config);

      set({ config });
      StorageService.saveConfig(config);
      applyConfigSideEffects();

      // Device-local settings (orientation, PIN, admin theme, local background
      // path) produce no dirty sections and are never pushed.
      if (dirty.length === 0) return;

      if (isLinked(config)) {
        StorageService.markSectionsDirty(dirty);
        if (!navigator.onLine) {
          // Queued. Without the dirty marker the edit would be stranded: the
          // local version never advances, so the next syncNow would see nothing
          // to send.
          set({ syncStatus: 'offline' });
          return;
        }
        set({ syncStatus: 'syncing' });
        try {
          await SupabaseSync.pushConfigToCloud(config, dirty);
          set({ syncStatus: 'synced' });
        } catch (e) {
          // The sections stay marked dirty, so syncNow retries.
          console.warn('[Store] push failed', e);
          set({ syncStatus: 'syncError' });
        }
      }
    },

    dismissAlert() {
      alertTimeout = null;
      alertGeneration += 1; // a manual dismiss outranks any pending audio callback
      AudioService.stop();
      const ds = get().displayState;
      if (ds === 'adhanAlert' || ds === 'iqamahAlert') {
        set({ displayState: inSlideshowPhase && slideshowEnabled() ? 'slideshow' : 'normal' });
      }
    },

    setSyncStatus(status: SyncStatus) {
      set({ syncStatus: status });
    },
  };
});
