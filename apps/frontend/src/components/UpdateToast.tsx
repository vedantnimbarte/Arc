import { useEffect, useState } from 'react';
import { ArrowUpCircle, Loader2, X } from 'lucide-react';
import { useSettings } from '../state/settings';
import { checkForUpdate, installUpdate, type UpdateInfo } from '../lib/updater';
import { Button, ErrorNote } from './ui';

// Wait for the app to finish booting before hitting the network — a terminal
// should be usable instantly, and nobody is waiting on an update check.
const CHECK_DELAY_MS = 4000;
const NOTES_CAP = 240;

/**
 * Corner card offering an available update (Tier 1.8). Deliberately not a
 * modal: an update is never urgent enough to block the terminal underneath.
 *
 * Checks once per launch, gated on the `autoUpdateCheck` setting. Dismissing
 * hides it until the next launch; Settings → About has a manual check.
 *
 * ponytail: launch-only check. Add an interval if long-lived sessions turn
 * out to miss releases for days.
 */
export function UpdateToast() {
  const autoUpdateCheck = useSettings((s) => s.autoUpdateCheck);
  const settingsHydrated = useSettings((s) => s.settingsHydrated);
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    // Hydration flips `autoUpdateCheck` to its stored value — checking before
    // that would ignore a user who turned it off.
    if (!settingsHydrated || !autoUpdateCheck) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void checkForUpdate().then((info) => {
        if (!cancelled) setUpdate(info);
      });
    }, CHECK_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [settingsHydrated, autoUpdateCheck]);

  if (!update || dismissed) return null;

  const installing = progress !== null;

  const onInstall = async () => {
    setError(null);
    setProgress(0);
    try {
      // Resolves into a relaunch, so there is normally no "after" here.
      await installUpdate(setProgress);
    } catch (err) {
      setProgress(null);
      setError(err);
    }
  };

  const notes =
    update.notes && update.notes.length > NOTES_CAP
      ? `${update.notes.slice(0, NOTES_CAP)}…`
      : update.notes;

  return (
    <div
      role="status"
      className="fixed bottom-4 right-4 z-[55] w-[340px] max-w-[92vw] animate-sheet-in overflow-hidden rounded-window bg-bg-panel shadow-sheet"
    >
      <div className="flex items-start gap-2.5 px-4 pb-2 pt-3.5">
        <ArrowUpCircle size={16} strokeWidth={2} className="mt-px shrink-0 text-accent" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="font-display text-sm font-semibold text-fg-base">
            A new version of Arc is ready
          </div>
          <p className="mt-1 font-display text-xs leading-relaxed text-fg-muted">
            Version {update.version} is available (you have {update.currentVersion}). Arc
            restarts to finish updating, so save anything you&apos;re working on first.
          </p>
          {notes && (
            <p className="mt-2 font-display text-xs leading-relaxed text-fg-muted">{notes}</p>
          )}
        </div>
        {!installing && (
          <button
            type="button"
            onClick={() => setDismissed(true)}
            aria-label="Dismiss"
            title="Dismiss"
            className="-mr-1 -mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg-base"
          >
            <X size={12} strokeWidth={2.2} />
          </button>
        )}
      </div>

      {error !== null && (
        <ErrorNote error={error} message="The update didn't install. Try again in a moment." className="mx-4 mb-2" />
      )}

      {installing && (
        <div
          role="progressbar"
          aria-label="Downloading update"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress ?? 0}
          className="mx-4 mb-2 h-1 overflow-hidden rounded-full bg-surface-3"
        >
          <div
            className="h-full bg-accent transition-[width] duration-200"
            style={{ width: `${progress}%` }}
          />
        </div>
      )}

      <div className="flex items-center justify-end gap-2 px-4 pb-3.5 pt-1">
        {!installing && (
          <Button variant="ghost" size="sm" onClick={() => setDismissed(true)}>
            Later
          </Button>
        )}
        <Button variant="primary" size="sm" onClick={() => void onInstall()} disabled={installing}>
          {installing && <Loader2 size={12} strokeWidth={2.2} className="animate-spin" />}
          {installing ? `Updating… ${progress}%` : error !== null ? 'Try again' : 'Restart to update'}
        </Button>
      </div>
    </div>
  );
}
