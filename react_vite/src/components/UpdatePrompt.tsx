/**
 * UpdatePrompt
 *
 * A small "update ready" bar on the display, shown once a newer APK has been
 * downloaded and verified. It takes remote focus so OK opens the installer, and
 * Later puts it away for a day: this screen belongs to the congregation, not to
 * the update.
 */
import { CSSProperties, useEffect, useRef, useState } from 'react';
import { useApkUpdate } from '../hooks/useApkUpdate';

const SNOOZE_KEY = 'apk_update_snoozed_until';
const SNOOZE_MS = 24 * 60 * 60 * 1000;

const readSnooze = (): number => {
  try {
    return Number(localStorage.getItem(SNOOZE_KEY) ?? 0) || 0;
  } catch {
    return 0;
  }
};

const buttonStyle: CSSProperties = {
  padding: '8px 16px',
  borderRadius: 8,
  border: '1px solid rgba(255,255,255,0.6)',
  color: '#fff',
  fontSize: 14,
  fontWeight: 600,
  whiteSpace: 'nowrap',
};

export default function UpdatePrompt() {
  const { state, latest, installError, install } = useApkUpdate();
  const [snoozedUntil, setSnoozedUntil] = useState(readSnooze);
  const installButton = useRef<HTMLButtonElement>(null);

  const visible = state === 'ready' && Date.now() >= snoozedUntil;

  // Bring it back when the day is up, without waiting for something else to
  // re-render the screen.
  useEffect(() => {
    const wait = snoozedUntil - Date.now();
    if (wait <= 0) return;
    const timer = setTimeout(() => setSnoozedUntil(0), Math.min(wait, SNOOZE_MS));
    return () => clearTimeout(timer);
  }, [snoozedUntil]);

  useEffect(() => {
    if (!visible) return;
    const active = document.activeElement;
    if (!active || active === document.body) installButton.current?.focus();
  }, [visible]);

  if (!visible) return null;

  const later = () => {
    const until = Date.now() + SNOOZE_MS;
    try {
      localStorage.setItem(SNOOZE_KEY, String(until));
    } catch {
      /* storage disabled -- it is still put away until the next launch */
    }
    setSnoozedUntil(until);
  };

  return (
    <div
      // The display opens settings on a triple tap; taps here are not that.
      onClick={(e) => e.stopPropagation()}
      className="absolute left-1/2 flex flex-wrap items-center justify-center"
      style={{
        top: 12,
        transform: 'translateX(-50%)',
        gap: 10,
        maxWidth: '92%',
        padding: '8px 12px',
        borderRadius: 12,
        // Fixed colours: --text is unreadable on --surface in some themes.
        background: 'rgba(15,23,42,0.94)',
        color: '#fff',
        border: '1px solid rgba(255,255,255,0.25)',
        boxShadow: '0 4px 20px rgba(0,0,0,0.35)',
        fontSize: 14,
        zIndex: 20,
      }}
    >
      <span>{installError ?? `Update ${latest} is ready`}</span>
      <button ref={installButton} className="update-prompt-btn" style={buttonStyle} onClick={() => void install()}>
        Install
      </button>
      <button className="update-prompt-btn" style={{ ...buttonStyle, borderColor: 'transparent' }} onClick={later}>
        Later
      </button>
    </div>
  );
}
