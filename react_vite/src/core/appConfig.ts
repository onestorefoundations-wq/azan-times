/**
 * appConfig.ts
 * TypeScript mirror of flutter_app/lib/core/app_config.dart.
 *
 * Field names are camelCase in TS; (de)serializers translate to/from the
 * snake_case JSON used by Supabase `config_json` and local storage so the
 * React app is byte-for-byte wire-compatible with the Flutter app.
 */

// ═══════════════════════════════════════════════════════════════
// JSON helpers
// ═══════════════════════════════════════════════════════════════

type Json = Record<string, any>;

const num = (v: unknown, fallback: number): number =>
  typeof v === 'number' && !Number.isNaN(v) ? v : fallback;
const int = (v: unknown, fallback: number): number => Math.trunc(num(v, fallback));
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const str = <T extends string>(v: unknown, fallback: T): T =>
  typeof v === 'string' ? (v as T) : fallback;
const strOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);

// ═══════════════════════════════════════════════════════════════
// MasjidProfile
// ═══════════════════════════════════════════════════════════════

export interface MasjidProfile {
  name: string;
  nameArabic: string | null;
  tenantId: string | null;
  latitude: number;
  longitude: number;
  timezoneId: string;
  calculationMethod: string;
  asrJuristicMethod: string;
  /**
   * 'calculated' derives the times from the coordinates above; 'calendar' reads
   * them off a printed timetable in core/prayerCalendars.ts instead. Calendars
   * cover only the dates transcribed from a sheet, so a calendar masjid still
   * needs its coordinates: dates outside the coverage fall back to calculating.
   */
  timeSource: 'calculated' | 'calendar';
  calendarId: string;
  calendarZone: string;
}

export const defaultMasjidProfile = (): MasjidProfile => ({
  name: 'Local Mosque',
  nameArabic: null,
  tenantId: null,
  // Malappuram, Kerala. 'Karachi' is the 18/18 degree convention, and
  // 'Standard' is the Shafi'i asr (one shadow length) followed in Kerala --
  // together these give the local Salafi timetable. Any masjid can override
  // all three in Settings > Location & Calc, and fine-tune per prayer in
  // Settings > Prayer Offsets.
  latitude: 11.051,
  longitude: 76.0711,
  timezoneId: 'Asia/Kolkata',
  calculationMethod: 'Karachi',
  asrJuristicMethod: 'Standard',
  timeSource: 'calculated',
  calendarId: 'kerala_salafi',
  calendarZone: 'kozhikode',
});

export const masjidProfileFromJson = (j: Json): MasjidProfile => ({
  name: str(j.name, 'Local Mosque'),
  nameArabic: strOrNull(j.name_arabic),
  tenantId: strOrNull(j.tenant_id),
  latitude: num(j.latitude, 11.051),
  longitude: num(j.longitude, 76.0711),
  timezoneId: str(j.timezone_id, 'Asia/Kolkata'),
  calculationMethod: str(j.calculation_method, 'Karachi'),
  asrJuristicMethod: str(j.asr_juristic_method, 'Standard'),
  timeSource: j.time_source === 'calendar' ? 'calendar' : 'calculated',
  calendarId: str(j.calendar_id, 'kerala_salafi'),
  calendarZone: str(j.calendar_zone, 'kozhikode'),
});

export const masjidProfileToJson = (p: MasjidProfile): Json => ({
  name: p.name,
  name_arabic: p.nameArabic,
  tenant_id: p.tenantId,
  latitude: p.latitude,
  longitude: p.longitude,
  timezone_id: p.timezoneId,
  calculation_method: p.calculationMethod,
  asr_juristic_method: p.asrJuristicMethod,
  time_source: p.timeSource,
  calendar_id: p.calendarId,
  calendar_zone: p.calendarZone,
});

// ═══════════════════════════════════════════════════════════════
// TimeAdjustments / PrayerOffset
// ═══════════════════════════════════════════════════════════════

export interface PrayerOffset {
  adhanOffset: number; // minutes, can be negative
  iqamahWait: number; // minutes after adhan
}

export type PrayerKey = 'fajr' | 'dhuhr' | 'asr' | 'maghrib' | 'isha';

export interface TimeAdjustments {
  fajr: PrayerOffset;
  dhuhr: PrayerOffset;
  asr: PrayerOffset;
  maghrib: PrayerOffset;
  isha: PrayerOffset;
}

export const defaultTimeAdjustments = (): TimeAdjustments => ({
  fajr: { adhanOffset: 0, iqamahWait: 25 },
  dhuhr: { adhanOffset: -2, iqamahWait: 15 },
  asr: { adhanOffset: 0, iqamahWait: 15 },
  maghrib: { adhanOffset: 0, iqamahWait: 5 },
  isha: { adhanOffset: 0, iqamahWait: 15 },
});

const offsetFromJson = (j: Json, prefix: string): PrayerOffset => ({
  adhanOffset: int(j[`${prefix}_adhan_offset`], 0),
  iqamahWait: int(j[`${prefix}_iqamah_wait`], 15),
});

export const timeAdjustmentsFromJson = (j: Json): TimeAdjustments => ({
  fajr: offsetFromJson(j, 'fajr'),
  dhuhr: offsetFromJson(j, 'dhuhr'),
  asr: offsetFromJson(j, 'asr'),
  maghrib: offsetFromJson(j, 'maghrib'),
  isha: offsetFromJson(j, 'isha'),
});

export const timeAdjustmentsToJson = (a: TimeAdjustments): Json => ({
  fajr_adhan_offset: a.fajr.adhanOffset,
  fajr_iqamah_wait: a.fajr.iqamahWait,
  dhuhr_adhan_offset: a.dhuhr.adhanOffset,
  dhuhr_iqamah_wait: a.dhuhr.iqamahWait,
  asr_adhan_offset: a.asr.adhanOffset,
  asr_iqamah_wait: a.asr.iqamahWait,
  maghrib_adhan_offset: a.maghrib.adhanOffset,
  maghrib_iqamah_wait: a.maghrib.iqamahWait,
  isha_adhan_offset: a.isha.adhanOffset,
  isha_iqamah_wait: a.isha.iqamahWait,
});

// ═══════════════════════════════════════════════════════════════
// FeaturesFormat
// ═══════════════════════════════════════════════════════════════

export type AdhanAlertMode = 'full_screen' | 'dismissible' | 'side_panel';

export interface FeaturesFormat {
  use24HourFormat: boolean;
  useArabicLabels: boolean;
  audioAlertsEnabled: boolean;
  adhanAlertMode: AdhanAlertMode;
  adhanAudio: string;
  iqamahAudio: string;
  /** How many times the alert file plays through, 1-10. */
  audioRepeatCount: number;
  showAnalogClock: boolean;
  analogClockSize: number;       // 50–200
  digitalClockSizePercent: number; // 40–120; scales the digital clock font
  displayLanguage: string;
}

export const defaultFeaturesFormat = (): FeaturesFormat => ({
  use24HourFormat: false,
  useArabicLabels: false,
  audioAlertsEnabled: true,
  adhanAlertMode: 'full_screen',
  adhanAudio: 'alert1.mp3',
  iqamahAudio: 'alert2.mp3',
  audioRepeatCount: 1,
  showAnalogClock: true,
  analogClockSize: 55,
  digitalClockSizePercent: 75,
  displayLanguage: 'en',
});

export const featuresFormatFromJson = (j: Json): FeaturesFormat => ({
  use24HourFormat: bool(j.use_24_hour_format, false),
  useArabicLabels: bool(j.use_arabic_labels, false),
  audioAlertsEnabled: bool(j.audio_alerts_enabled, true),
  adhanAlertMode: str(j.adhan_alert_mode, 'full_screen'),
  adhanAudio: str(j.adhan_audio, 'alert1.mp3'),
  iqamahAudio: str(j.iqamah_audio, 'alert2.mp3'),
  audioRepeatCount: Math.max(1, Math.min(10, int(j.audio_repeat_count, 1))),
  showAnalogClock: bool(j.show_analog_clock, true),
  analogClockSize: int(j.analog_clock_size, 55),
  digitalClockSizePercent: int(j.digital_clock_size_percent, 75),
  displayLanguage: str(j.display_language, 'en'),
});

export const featuresFormatToJson = (f: FeaturesFormat): Json => ({
  use_24_hour_format: f.use24HourFormat,
  use_arabic_labels: f.useArabicLabels,
  audio_alerts_enabled: f.audioAlertsEnabled,
  adhan_alert_mode: f.adhanAlertMode,
  adhan_audio: f.adhanAudio,
  iqamah_audio: f.iqamahAudio,
  audio_repeat_count: f.audioRepeatCount,
  show_analog_clock: f.showAnalogClock,
  analog_clock_size: f.analogClockSize,
  digital_clock_size_percent: f.digitalClockSizePercent,
  display_language: f.displayLanguage,
});

// ═══════════════════════════════════════════════════════════════
// TickerSettings
// ═══════════════════════════════════════════════════════════════

export interface TickerSettings {
  enabled: boolean;
  messages: string[];
  speed: number; // pixels per second
}

export const defaultTickerSettings = (): TickerSettings => ({
  // Off for new installs. The Focus template pins its own summary bar to the
  // bottom edge, and a scrolling banner under it is one moving thing too many.
  // tickerSettingsFromJson still defaults to true, so a display that already
  // has a ticker keeps it.
  enabled: false,
  messages: ['Welcome to our Masjid!'],
  speed: 50,
});

export const tickerSettingsFromJson = (j: Json): TickerSettings => ({
  enabled: bool(j.enabled, true),
  messages: Array.isArray(j.messages) ? (j.messages as string[]) : ['Welcome to our Masjid!'],
  speed: int(j.speed, 50),
});

export const tickerSettingsToJson = (t: TickerSettings): Json => ({
  enabled: t.enabled,
  messages: t.messages,
  speed: t.speed,
});

// ═══════════════════════════════════════════════════════════════
// QuotesSettings
// ═══════════════════════════════════════════════════════════════
//
// Hadith / ayah cards shown by the Focus template's rotating panel. Kept
// separate from the ticker: a ticker line is a short announcement that scrolls
// past, a quote is a paragraph the congregation reads while waiting, and the
// two are edited by different people at different times.

export interface QuoteEntry {
  id: string;
  text: string;
  /** Attribution line, e.g. "Daraqutni, Hasan". Blank hides the line entirely. */
  source: string;
}

export interface QuotesSettings {
  enabled: boolean;
  /** How long one quote stays on screen before the panel rotates. */
  rotationSeconds: number;
  entries: QuoteEntry[];
}

export const defaultQuotesSettings = (): QuotesSettings => ({
  enabled: true,
  rotationSeconds: 20,
  entries: [],
});

const quoteEntryFromJson = (j: Json): QuoteEntry => ({
  id: str(j.id, ''),
  text: str(j.text, ''),
  source: str(j.source, ''),
});

const quoteEntryToJson = (q: QuoteEntry): Json => ({
  id: q.id,
  text: q.text,
  source: q.source,
});

export const quotesSettingsFromJson = (j: Json): QuotesSettings => ({
  enabled: bool(j.enabled, true),
  rotationSeconds: int(j.rotation_seconds, 20),
  entries: Array.isArray(j.entries)
    ? (j.entries as Json[]).map(quoteEntryFromJson).filter((q) => q.text.trim() !== '')
    : [],
});

export const quotesSettingsToJson = (q: QuotesSettings): Json => ({
  enabled: q.enabled,
  rotation_seconds: q.rotationSeconds,
  entries: q.entries.map(quoteEntryToJson),
});

// ═══════════════════════════════════════════════════════════════
// SlideshowSettings / SlideAsset
// ═══════════════════════════════════════════════════════════════

export interface SlideAsset {
  id: string;
  filename: string;
  localPath: string; // url, data: URI, or cached blob URL
  uploadedAt: number; // epoch ms
}

export const slideAssetFromJson = (j: Json): SlideAsset => ({
  id: str(j.id, ''),
  filename: str(j.filename, ''),
  localPath: str(j.local_path, ''),
  uploadedAt: int(j.uploaded_at, 0),
});

export const slideAssetToJson = (s: SlideAsset): Json => ({
  id: s.id,
  filename: s.filename,
  local_path: s.localPath,
  uploaded_at: s.uploadedAt,
});

export type SlideshowDisplayMode = 'full_screen' | 'corner_overlay' | 'split_screen';
export type OverlayCorner = 'top_right' | 'top_left' | 'bottom_right' | 'bottom_left';

export interface SlideshowSettings {
  enabled: boolean;
  tvScreenDurationMins: number;
  tvScreenExtraSecs: number;
  slideshowRunDurationMins: number;
  slideshowRunExtraSecs: number;
  durationPerImageSeconds: number;
  pauseBeforeAdhanMins: number;
  pauseAfterIqamahMins: number;
  displayMode: SlideshowDisplayMode;
  overlayCorner: OverlayCorner;
  overlaySizePercent: number;
  images: SlideAsset[];
  landscapeImages: SlideAsset[];
  portraitImages: SlideAsset[];
}

/**
 * There used to be a slide bundled with the app, shown until a mosque uploaded
 * its own. It was one organisation's banner on every display that installed the
 * app, which is not a default any mosque asked for, so it is gone -- along with
 * the file it pointed at. Devices that saved it into their settings are cleaned
 * up on load; see slideshowSettingsFromJson.
 */
const REMOVED_BUILTIN_SLIDE_ID = 'builtin_peace_radio_banner';

export const defaultSlideshowSettings = (): SlideshowSettings => ({
  enabled: true,
  tvScreenDurationMins: 5,
  tvScreenExtraSecs: 0,
  slideshowRunDurationMins: 3,
  slideshowRunExtraSecs: 0,
  durationPerImageSeconds: 5,
  pauseBeforeAdhanMins: 2,
  pauseAfterIqamahMins: 15,
  displayMode: 'full_screen',
  overlayCorner: 'top_right',
  overlaySizePercent: 25,
  // Empty: a new display shows prayer times only until the mosque uploads its
  // own slides. slideshowEnabled() requires hasSlidesAvailable(), so `enabled`
  // staying true costs nothing -- the slideshow phase is simply never entered.
  images: [],
  landscapeImages: [],
  portraitImages: [],
});

export const tvScreenTotalSecs = (s: SlideshowSettings): number =>
  s.tvScreenDurationMins * 60 + s.tvScreenExtraSecs;
export const slideshowRunTotalSecs = (s: SlideshowSettings): number =>
  s.slideshowRunDurationMins * 60 + s.slideshowRunExtraSecs;

/** Right image list for the given orientation; falls back to legacy [images]. */
export const imagesForOrientation = (s: SlideshowSettings, isPortrait: boolean): SlideAsset[] => {
  if (isPortrait) return s.portraitImages.length ? s.portraitImages : s.images;
  return s.landscapeImages.length ? s.landscapeImages : s.images;
};

/**
 * The removed built-in slide is dropped here rather than left in the list: every
 * display installed before it was removed has it saved in its settings, and the
 * file it points at no longer ships, so keeping it would put a broken image in
 * the rotation on exactly the devices that never chose it.
 */
const parseAssets = (raw: unknown): SlideAsset[] =>
  Array.isArray(raw)
    ? raw
        .map((e) => slideAssetFromJson(e as Json))
        .filter((a) => a.id !== REMOVED_BUILTIN_SLIDE_ID)
    : [];

export const slideshowSettingsFromJson = (j: Json): SlideshowSettings => ({
  enabled: bool(j.enabled, false),
  tvScreenDurationMins: int(j.tv_screen_duration_mins ?? j.interval_minutes, 5),
  tvScreenExtraSecs: int(j.tv_screen_extra_secs, 0),
  slideshowRunDurationMins: int(j.slideshow_run_duration_mins, 3),
  slideshowRunExtraSecs: int(j.slideshow_run_extra_secs, 0),
  durationPerImageSeconds: int(j.duration_per_image_seconds, 5),
  pauseBeforeAdhanMins: int(j.pause_before_adhan_mins, 2),
  pauseAfterIqamahMins: int(j.pause_after_iqamah_mins, 15),
  displayMode: str(j.display_mode, 'full_screen'),
  overlayCorner: str(j.overlay_corner, 'top_right'),
  overlaySizePercent: int(j.overlay_size_percent, 25),
  images: parseAssets(j.images),
  landscapeImages: parseAssets(j.landscape_images),
  portraitImages: parseAssets(j.portrait_images),
});

export const slideshowSettingsToJson = (s: SlideshowSettings): Json => ({
  enabled: s.enabled,
  tv_screen_duration_mins: s.tvScreenDurationMins,
  tv_screen_extra_secs: s.tvScreenExtraSecs,
  slideshow_run_duration_mins: s.slideshowRunDurationMins,
  slideshow_run_extra_secs: s.slideshowRunExtraSecs,
  duration_per_image_seconds: s.durationPerImageSeconds,
  pause_before_adhan_mins: s.pauseBeforeAdhanMins,
  pause_after_iqamah_mins: s.pauseAfterIqamahMins,
  display_mode: s.displayMode,
  overlay_corner: s.overlayCorner,
  overlay_size_percent: s.overlaySizePercent,
  images: s.images.map(slideAssetToJson),
  landscape_images: s.landscapeImages.map(slideAssetToJson),
  portrait_images: s.portraitImages.map(slideAssetToJson),
});

// ═══════════════════════════════════════════════════════════════
// JumuahSettings
// ═══════════════════════════════════════════════════════════════

export interface JumuahSettings {
  enabled: boolean;
  khutbahTime: string; // HH:mm
  iqamahTime: string; // HH:mm
  displayLabel: string;
}

export const defaultJumuahSettings = (): JumuahSettings => ({
  enabled: true,
  khutbahTime: '13:00',
  iqamahTime: '13:30',
  displayLabel: "Jumu'ah",
});

export const jumuahSettingsFromJson = (j: Json): JumuahSettings => ({
  enabled: bool(j.enabled, true),
  khutbahTime: str(j.khutbah_time, '13:00'),
  iqamahTime: str(j.iqamah_time, '13:30'),
  displayLabel: str(j.display_label, "Jumu'ah"),
});

export const jumuahSettingsToJson = (j: JumuahSettings): Json => ({
  enabled: j.enabled,
  khutbah_time: j.khutbahTime,
  iqamah_time: j.iqamahTime,
  display_label: j.displayLabel,
});

// ═══════════════════════════════════════════════════════════════
// SyncMeta (device-local; display fields synced via display_settings)
// ═══════════════════════════════════════════════════════════════

export type DisplayOrientation =
  | 'auto'
  | 'landscape'
  | 'landscape-flip'
  | 'portrait'
  | 'portrait-flip';

/**
 * Which display layout to render.
 *
 * 'classic' -- the original clock panel beside a full prayer table.
 * 'focus'   -- a pinned summary bar with a rotating panel above it: next
 *              prayer, quotes, then slideshow images.
 */
export type DisplayTemplate = 'classic' | 'focus';

export interface SyncMeta {
  deviceId: string | null;
  supabaseConfigVersion: number;
  lastSuccessfulSync: number | null; // epoch ms
  linkedUsername: string | null;
  linkedMobile: string | null;
  linkedEmail: string | null;
  linkedMosqueName: string | null;
  displayOrientation: DisplayOrientation;
  displayTemplate: DisplayTemplate;
  /**
   * Which of the 12 display themes this masjid uses, or null for a screen whose
   * theme predates syncing -- see theme.ts.
   */
  displayThemeId: string | null;
  customBackgroundPath: string | null;
  displayFontFamily: string | null;
  primaryTextColor: string | null;
  secondaryTextColor: string | null;
  prayerNameColor: string | null;
  prayerTimeColor: string | null;
  dateTextColor: string | null;
  tickerTextColor: string | null;
  adminLightTheme: boolean;
  pinEnabled: boolean;
  pinHash: string | null;
  backgroundImages: string[];
  activeBackgroundMediaId: string | null;
  showOrientationFab: boolean;
}

export const defaultSyncMeta = (): SyncMeta => ({
  deviceId: null,
  supabaseConfigVersion: 0,
  lastSuccessfulSync: null,
  linkedUsername: null,
  linkedMobile: null,
  linkedEmail: null,
  linkedMosqueName: null,
  displayOrientation: 'auto',
  // New installs get the Focus template. Existing ones keep Classic -- see the
  // deliberate default mismatch in syncMetaFromJson below.
  displayTemplate: 'focus',
  displayThemeId: null,
  customBackgroundPath: null,
  displayFontFamily: null,
  primaryTextColor: null,
  secondaryTextColor: null,
  prayerNameColor: null,
  prayerTimeColor: null,
  dateTextColor: null,
  tickerTextColor: null,
  adminLightTheme: false,
  pinEnabled: false,
  pinHash: null,
  backgroundImages: [],
  activeBackgroundMediaId: null,
  showOrientationFab: true,
});

export const syncMetaFromJson = (j: Json): SyncMeta => ({
  deviceId: strOrNull(j.device_id),
  supabaseConfigVersion: int(j.supabase_config_version, 0),
  lastSuccessfulSync: typeof j.last_successful_sync === 'number' ? j.last_successful_sync : null,
  linkedUsername: strOrNull(j.linked_username),
  linkedMobile: strOrNull(j.linked_mobile),
  linkedEmail: strOrNull(j.linked_email),
  linkedMosqueName: strOrNull(j.linked_mosque_name),
  displayOrientation: str(j.display_orientation, 'auto'),
  // Defaults to 'classic', unlike defaultSyncMeta(). Stored JSON without the
  // key means a screen configured before templates existed, and silently
  // relaying out a mosque's working display is not an upgrade.
  displayTemplate: str(j.display_template, 'classic') as DisplayTemplate,
  displayThemeId: strOrNull(j.display_theme_id),
  customBackgroundPath: strOrNull(j.custom_background_path),
  displayFontFamily: strOrNull(j.display_font_family),
  primaryTextColor: strOrNull(j.primary_text_color),
  secondaryTextColor: strOrNull(j.secondary_text_color),
  prayerNameColor: strOrNull(j.prayer_name_color),
  prayerTimeColor: strOrNull(j.prayer_time_color),
  dateTextColor: strOrNull(j.date_text_color),
  tickerTextColor: strOrNull(j.ticker_text_color),
  adminLightTheme: bool(j.admin_light_theme, false),
  pinEnabled: bool(j.pin_enabled, false),
  pinHash: strOrNull(j.pin_hash),
  backgroundImages: Array.isArray(j.background_images) ? (j.background_images as string[]) : [],
  activeBackgroundMediaId: strOrNull(j.active_background_media_id),
  showOrientationFab: bool(j.show_orientation_fab, true),
});

export const syncMetaToJson = (m: SyncMeta): Json => ({
  device_id: m.deviceId,
  supabase_config_version: m.supabaseConfigVersion,
  last_successful_sync: m.lastSuccessfulSync,
  linked_username: m.linkedUsername,
  linked_mobile: m.linkedMobile,
  linked_email: m.linkedEmail,
  linked_mosque_name: m.linkedMosqueName,
  display_orientation: m.displayOrientation,
  display_template: m.displayTemplate,
  display_theme_id: m.displayThemeId,
  custom_background_path: m.customBackgroundPath,
  display_font_family: m.displayFontFamily,
  primary_text_color: m.primaryTextColor,
  secondary_text_color: m.secondaryTextColor,
  prayer_name_color: m.prayerNameColor,
  prayer_time_color: m.prayerTimeColor,
  date_text_color: m.dateTextColor,
  ticker_text_color: m.tickerTextColor,
  admin_light_theme: m.adminLightTheme,
  pin_enabled: m.pinEnabled,
  pin_hash: m.pinHash,
  background_images: m.backgroundImages,
  active_background_media_id: m.activeBackgroundMediaId,
  show_orientation_fab: m.showOrientationFab,
});

// ── Color resolution (hex → CSS color string, with Flutter defaults) ──

const parseHex = (hex: string | null, fallback: string): string => {
  if (!hex) return fallback;
  let h = hex.replace('#', '');
  if (h.length === 6 || h.length === 8) return `#${h}`;
  return fallback;
};

/** Read a CSS var from :root at call-time (SSR-safe: falls back to staticFallback). */
const cssVar = (name: string, staticFallback: string): string => {
  if (typeof document === 'undefined') return staticFallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || staticFallback;
};

export const resolvedColors = (m: SyncMeta) => ({
  primary:    parseHex(m.primaryTextColor,   cssVar('--c-primary',    '#FFFFFF')),
  secondary:  parseHex(m.secondaryTextColor, cssVar('--c-secondary',  '#00D4AA')),
  prayerName: parseHex(m.prayerNameColor,    cssVar('--c-prayer-name','#B8D4E8')),
  prayerTime: parseHex(m.prayerTimeColor,    cssVar('--c-prayer-time','#B8D4E8')),
  dateText:   parseHex(m.dateTextColor,      cssVar('--c-date',       '#7FA8C4')),
  ticker:     parseHex(m.tickerTextColor,    cssVar('--c-ticker',     '#00D4AA')),
});

// ═══════════════════════════════════════════════════════════════
// Root AppConfig
// ═══════════════════════════════════════════════════════════════

export interface AppConfig {
  profile: MasjidProfile;
  adjustments: TimeAdjustments;
  features: FeaturesFormat;
  slideshow: SlideshowSettings;
  jumuah: JumuahSettings;
  ticker: TickerSettings;
  quotes: QuotesSettings;
  meta: SyncMeta;
}

export const defaultAppConfig = (): AppConfig => ({
  profile: defaultMasjidProfile(),
  adjustments: defaultTimeAdjustments(),
  features: defaultFeaturesFormat(),
  slideshow: defaultSlideshowSettings(),
  jumuah: defaultJumuahSettings(),
  ticker: defaultTickerSettings(),
  quotes: defaultQuotesSettings(),
  meta: defaultSyncMeta(),
});

export const isLinked = (c: AppConfig): boolean =>
  c.profile.tenantId != null && c.profile.tenantId !== '';

/** Deserialize from the local-storage section map. */
export const appConfigFromStorageMap = (map: Json): AppConfig => ({
  profile: map.masjid_profile ? masjidProfileFromJson(map.masjid_profile) : defaultMasjidProfile(),
  adjustments: map.time_adjustments
    ? timeAdjustmentsFromJson(map.time_adjustments)
    : defaultTimeAdjustments(),
  features: map.features_format ? featuresFormatFromJson(map.features_format) : defaultFeaturesFormat(),
  slideshow: map.slideshow_settings
    ? slideshowSettingsFromJson(map.slideshow_settings)
    : defaultSlideshowSettings(),
  jumuah: map.jumuah_settings ? jumuahSettingsFromJson(map.jumuah_settings) : defaultJumuahSettings(),
  ticker: map.ticker_settings ? tickerSettingsFromJson(map.ticker_settings) : defaultTickerSettings(),
  quotes: map.quotes_settings ? quotesSettingsFromJson(map.quotes_settings) : defaultQuotesSettings(),
  meta: map.sync_meta ? syncMetaFromJson(map.sync_meta) : defaultSyncMeta(),
});

/**
 * The cloud config is split into independently versioned sections. A push
 * carries only the sections that actually changed, so a phone editing prayer
 * times and a TV editing the theme no longer overwrite each other, and a TV
 * that has been offline for a week cannot revert sections it never touched.
 */
export const CONFIG_SECTIONS = [
  'masjid_profile',
  'time_adjustments',
  'features_format',
  'slideshow_settings',
  'jumuah_settings',
  'ticker_settings',
  'quotes_settings',
  'display_settings',
] as const;

export type ConfigSection = (typeof CONFIG_SECTIONS)[number];

export type SectionVersions = Partial<Record<ConfigSection, number>>;

/**
 * Meta fields that describe one physical screen rather than the mosque, and so
 * never leave the device: which way this panel is mounted, the image sitting on
 * its local disk, and the PIN protecting its own settings menu. Syncing these
 * rotated every TV in a masjid at once and put the PIN hash in a row a public
 * endpoint reads from.
 */
export const DEVICE_LOCAL_META_KEYS = [
  'displayOrientation',
  'showOrientationFab',
  'customBackgroundPath',
  'adminLightTheme',
  'pinEnabled',
  'pinHash',
] as const;

/** Serialize to the Supabase config_json shape, one section at a time. */
export const appConfigToCloudSections = (c: AppConfig): Record<ConfigSection, Json> => ({
  masjid_profile: masjidProfileToJson(c.profile),
  time_adjustments: timeAdjustmentsToJson(c.adjustments),
  features_format: featuresFormatToJson(c.features),
  slideshow_settings: slideshowSettingsToJson(c.slideshow),
  jumuah_settings: jumuahSettingsToJson(c.jumuah),
  ticker_settings: tickerSettingsToJson(c.ticker),
  quotes_settings: quotesSettingsToJson(c.quotes),
  // Mosque-wide presentation only. Orientation, PIN, admin theme and the local
  // background path are deliberately absent -- see DEVICE_LOCAL_META_KEYS.
  display_settings: {
    display_font_family: c.meta.displayFontFamily,
    // Mosque-wide: every screen in one masjid should look alike. Orientation
    // stays device-local because screens are physically mounted differently.
    display_template: c.meta.displayTemplate,
    // Mosque-wide for the same reason as the template: the theme is what the
    // congregation sees. `theme_id` is the key the Flutter client already used.
    theme_id: c.meta.displayThemeId,
    primary_text_color: c.meta.primaryTextColor,
    secondary_text_color: c.meta.secondaryTextColor,
    prayer_name_color: c.meta.prayerNameColor,
    prayer_time_color: c.meta.prayerTimeColor,
    date_text_color: c.meta.dateTextColor,
    ticker_text_color: c.meta.tickerTextColor,
    background_images: c.meta.backgroundImages,
    active_background_media_id: c.meta.activeBackgroundMediaId,
  },
});

export const appConfigToCloudJson = (c: AppConfig): Json =>
  appConfigToCloudSections(c) as unknown as Json;

/**
 * Which sections differ between two configs. Drives the section-wise push, so
 * callers never have to declare what they edited.
 */
export const changedSections = (a: AppConfig, b: AppConfig): ConfigSection[] => {
  const left = appConfigToCloudSections(a);
  const right = appConfigToCloudSections(b);
  return CONFIG_SECTIONS.filter(
    (name) => JSON.stringify(left[name]) !== JSON.stringify(right[name]),
  );
};

/**
 * Replays the edits made between [base] and [edited] onto [latest], field by
 * field. A field the user did not touch takes its value from [latest], so a
 * form opened before a cloud pull cannot put the older values back on save.
 */
export const rebaseConfig = (base: AppConfig, edited: AppConfig, latest: AppConfig): AppConfig => {
  const rebaseGroup = <T extends object>(b: T, e: T, l: T): T => {
    const next = { ...l };
    for (const key of Object.keys(e) as (keyof T)[]) {
      if (JSON.stringify(e[key]) !== JSON.stringify(b[key])) next[key] = e[key];
    }
    return next;
  };
  return {
    profile: rebaseGroup(base.profile, edited.profile, latest.profile),
    adjustments: rebaseGroup(base.adjustments, edited.adjustments, latest.adjustments),
    features: rebaseGroup(base.features, edited.features, latest.features),
    slideshow: rebaseGroup(base.slideshow, edited.slideshow, latest.slideshow),
    jumuah: rebaseGroup(base.jumuah, edited.jumuah, latest.jumuah),
    ticker: rebaseGroup(base.ticker, edited.ticker, latest.ticker),
    quotes: rebaseGroup(base.quotes, edited.quotes, latest.quotes),
    meta: rebaseGroup(base.meta, edited.meta, latest.meta),
  };
};

/**
 * Apply a subset of cloud sections onto the current config, leaving every other
 * section — and all device-local meta — untouched.
 */
export const applyCloudSections = (
  current: AppConfig,
  sections: Partial<Record<ConfigSection, Json>>,
): AppConfig => {
  const next: AppConfig = { ...current, meta: { ...current.meta } };

  if (sections.masjid_profile) {
    const incoming = masjidProfileFromJson(sections.masjid_profile);
    // tenantId is how this device knows which account it belongs to; it is not
    // the cloud's to reassign.
    next.profile = { ...incoming, tenantId: current.profile.tenantId };
  }
  if (sections.time_adjustments) next.adjustments = timeAdjustmentsFromJson(sections.time_adjustments);
  if (sections.features_format) next.features = featuresFormatFromJson(sections.features_format);
  if (sections.slideshow_settings) next.slideshow = slideshowSettingsFromJson(sections.slideshow_settings);
  if (sections.jumuah_settings) next.jumuah = jumuahSettingsFromJson(sections.jumuah_settings);
  if (sections.ticker_settings) next.ticker = tickerSettingsFromJson(sections.ticker_settings);
  if (sections.quotes_settings) next.quotes = quotesSettingsFromJson(sections.quotes_settings);

  if (sections.display_settings) {
    const ds = sections.display_settings;
    next.meta = {
      ...next.meta,
      displayFontFamily: strOrNull(ds.display_font_family),
      primaryTextColor: strOrNull(ds.primary_text_color),
      secondaryTextColor: strOrNull(ds.secondary_text_color),
      prayerNameColor: strOrNull(ds.prayer_name_color),
      prayerTimeColor: strOrNull(ds.prayer_time_color),
      dateTextColor: strOrNull(ds.date_text_color),
      tickerTextColor: strOrNull(ds.ticker_text_color),
      displayTemplate: str(ds.display_template, next.meta.displayTemplate) as DisplayTemplate,
      displayThemeId: strOrNull(ds.theme_id) ?? next.meta.displayThemeId,
      backgroundImages: Array.isArray(ds.background_images) ? (ds.background_images as string[]) : [],
      activeBackgroundMediaId: strOrNull(ds.active_background_media_id),
    };
  }

  return next;
};

/**
 * Deserialize from Supabase config_json, preserving [localMeta] device-local
 * fields while applying cloud display settings.
 */
export const appConfigFromCloudJson = (j: Json, localMeta?: SyncMeta): AppConfig => {
  const ds: Json = j.display_settings ?? {};
  const base = localMeta ?? defaultSyncMeta();
  // Device-local meta (orientation, PIN, admin theme, local background path)
  // is carried over from `base` untouched -- the cloud does not describe this
  // physical screen. See DEVICE_LOCAL_META_KEYS.
  const mergedMeta: SyncMeta = {
    ...base,
    displayFontFamily: strOrNull(ds.display_font_family),
    primaryTextColor: strOrNull(ds.primary_text_color),
    secondaryTextColor: strOrNull(ds.secondary_text_color),
    prayerNameColor: strOrNull(ds.prayer_name_color),
    prayerTimeColor: strOrNull(ds.prayer_time_color),
    dateTextColor: strOrNull(ds.date_text_color),
    tickerTextColor: strOrNull(ds.ticker_text_color),
    displayTemplate: str(ds.display_template, base.displayTemplate) as DisplayTemplate,
    displayThemeId: strOrNull(ds.theme_id) ?? base.displayThemeId,
    backgroundImages: Array.isArray(ds.background_images) ? (ds.background_images as string[]) : [],
    activeBackgroundMediaId: strOrNull(ds.active_background_media_id),
  };

  return {
    profile: j.masjid_profile ? masjidProfileFromJson(j.masjid_profile) : defaultMasjidProfile(),
    adjustments: j.time_adjustments
      ? timeAdjustmentsFromJson(j.time_adjustments)
      : defaultTimeAdjustments(),
    features: j.features_format ? featuresFormatFromJson(j.features_format) : defaultFeaturesFormat(),
    slideshow: j.slideshow_settings
      ? slideshowSettingsFromJson(j.slideshow_settings)
      : defaultSlideshowSettings(),
    jumuah: j.jumuah_settings ? jumuahSettingsFromJson(j.jumuah_settings) : defaultJumuahSettings(),
    ticker: j.ticker_settings ? tickerSettingsFromJson(j.ticker_settings) : defaultTickerSettings(),
    quotes: j.quotes_settings ? quotesSettingsFromJson(j.quotes_settings) : defaultQuotesSettings(),
    meta: mergedMeta,
  };
};
