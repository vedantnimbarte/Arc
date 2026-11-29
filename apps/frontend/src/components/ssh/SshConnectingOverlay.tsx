import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { HANDSHAKE_STEPS, useSsh, type HandshakeStep } from '../../state/ssh';
import { cn } from '../../lib/cn';
import { Button } from '../ui';

interface SshConnectingOverlayProps {
  /** Null while the handshake is still running inside `connect`. */
  sessionId: string | null;
  hostName: string;
  hostLine: string;
  onCancel: () => void;
}

const STEP_LABEL: Record<HandshakeStep, string> = {
  resolve: 'Finding the server',
  tcp: 'Opening a connection',
  kex: "Checking the server's identity",
  auth: 'Signing in',
  channel: 'Starting the shell',
  ready: 'Ready',
};

/** Connecting overlay shown over the xterm canvas before the channel goes
 *  `ready`. Renders a 6-dot progress that fills as each handshake step
 *  completes (`resolve → tcp → kex → auth → channel → ready`), the host
 *  identity for context, and the most-recent log line as a quiet ticker.
 *
 *  Crossfade out is handled by the parent: when status flips to
 *  `connected`, the parent simply unmounts this component. */
export function SshConnectingOverlay({
  sessionId,
  hostName,
  hostLine,
  onCancel,
}: SshConnectingOverlayProps) {
  const session = useSsh((s) => (sessionId ? s.sessions[sessionId] : undefined));
  const lastLine = session?.log[session.log.length - 1];

  // Pulse the active dot — visual cue that something is moving even when
  // the current step is taking longer than expected.
  const [pulse, setPulse] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setPulse((p) => p + 1), 600);
    return () => window.clearInterval(id);
  }, []);

  const progress = session?.progress ?? 0;
  const step = HANDSHAKE_STEPS[Math.min(progress, HANDSHAKE_STEPS.length - 1)]!;

  return (
    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-6 bg-bg-base animate-fade-in motion-reduce:animate-none">
      <div className="flex flex-col items-center gap-1">
        <div className="font-display text-lg text-fg-base">Connecting to {hostName}</div>
        <div className="font-mono text-xs text-fg-muted">{hostLine}</div>
      </div>

      <div className="flex flex-col items-center gap-3">
        <div className="flex items-center gap-2.5" aria-hidden>
          {HANDSHAKE_STEPS.map((s, i) => (
            <span
              key={s}
              title={STEP_LABEL[s]}
              className={cn(
                // Reduced motion: the active dot holds steady instead of blinking.
                'inline-block h-2 w-2 rounded-full transition-opacity duration-300 motion-reduce:transition-none',
                i === progress && 'motion-reduce:!opacity-70',
                i < progress
                  ? 'bg-accent'
                  : i === progress
                    ? cn('bg-accent', pulse % 2 === 0 ? 'opacity-70' : 'opacity-30')
                    : 'bg-surface-3',
              )}
            />
          ))}
        </div>
        <div role="status" className="font-display text-sm text-fg-muted">
          {STEP_LABEL[step]}…
        </div>
      </div>

      <div className="h-4 max-w-[80%] truncate font-mono text-2xs text-fg-subtle">
        {lastLine?.msg ?? ''}
      </div>

      <Button icon={X} onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}
