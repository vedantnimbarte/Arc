import { useEffect, useRef, useState } from 'react';
import { useSettings } from '../state/settings';
import { useWorkspace } from '../state/workspace';
import { cn } from '../lib/cn';

// Flicker guard only. The splash exists to cover hydration, not to perform —
// it lifts the moment both stores are ready. Anything longer is startup time
// we're choosing to spend.
const MIN_MS = 220;
// Matches the overlay's `duration-[260ms]` fade.
const EXIT_MS = 260;

/**
 * Boot splash for the main window: the mark and name on the app's own chrome
 * colour while the stores hydrate, then a short fade. Mounted once in
 * main.tsx, only for `<App />` (Settings/Git sub-windows skip it). No props.
 *
 * Motion is a CSS opacity transition — this renders on the boot path, so it
 * must not drag an animation runtime into the entry chunk.
 */
export function Splash() {
  const settingsHydrated = useSettings((s) => s.settingsHydrated);
  const workspaceHydrated = useWorkspace((s) => s.hydrated);
  const [minElapsed, setMinElapsed] = useState(false);
  // 'up' → covering the app, 'leaving' → playing the exit, 'gone' → unmounted.
  const [phase, setPhase] = useState<'up' | 'leaving' | 'gone'>('up');

  useEffect(() => {
    const t = setTimeout(() => setMinElapsed(true), MIN_MS);
    return () => clearTimeout(t);
  }, []);

  const ready = settingsHydrated && workspaceHydrated && minElapsed;

  // Drive the exit ourselves — CSS can animate the fade, but only JS can
  // unmount afterwards, so a full-window layer isn't left parked at opacity 0.
  //
  // `ready` alone is the dependency, and a ref latches the transition. Adding
  // `phase` here would re-run the effect the moment we set 'leaving', and the
  // cleanup would cancel the very timer meant to unmount us.
  const exitingRef = useRef(false);
  useEffect(() => {
    if (!ready || exitingRef.current) return;
    exitingRef.current = true;
    setPhase('leaving');
    const t = setTimeout(() => setPhase('gone'), EXIT_MS);
    return () => clearTimeout(t);
  }, [ready]);

  if (phase === 'gone') return null;
  return <SplashOverlay leaving={phase === 'leaving'} />;
}

function SplashOverlay({ leaving }: { leaving: boolean }) {
  return (
    <div
      role="status"
      aria-label="Arc is starting"
      className={cn(
        'fixed inset-0 z-[9999] flex select-none items-center justify-center bg-bg-chrome',
        'transition-opacity duration-[260ms] ease-out motion-reduce:transition-none',
        leaving && 'pointer-events-none opacity-0',
      )}
      // @ts-expect-error -- Tauri drag region attribute keeps the frameless window draggable.
      style={{ WebkitAppRegion: 'drag' }}
    >
      <div className="flex flex-col items-center gap-3">
        <img src="/arc-logo.png" alt="" width={64} height={64} draggable={false} />
        <h1 className="font-display text-2xl font-semibold text-fg-base">Arc</h1>
        <p className="font-display text-sm text-fg-muted">Your terminal, code and git in one place</p>
      </div>
    </div>
  );
}
