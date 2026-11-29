import { useEffect, useRef, useState } from 'react';
import { Check, Copy, ShieldQuestion } from 'lucide-react';
import {
  onSshHostKeyPrompt,
  sshHostKeyRespond,
  type SshHostKeyPrompt as Prompt,
} from '../../lib/tauri';
import { Button } from '../ui';

/**
 * Asked once per host Arc has never connected to.
 *
 * A handshake is parked on every one of these, so it must always produce an
 * answer — Escape, the backdrop, and the close path all refuse rather than
 * dismiss, because silently doing nothing would leave the connection hanging
 * and, worse, teach people that the prompt is noise.
 *
 * A host key that *changed* never gets here. That case is refused in Rust with
 * no override, on purpose: an override button is exactly what someone being
 * intercepted would click.
 */
export function HostKeyPrompt() {
  // Two connections can race (a terminal and a remote workspace on the same
  // host), so prompts queue rather than clobbering each other.
  const [queue, setQueue] = useState<Prompt[]>([]);
  const [copied, setCopied] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let un: (() => void) | undefined;
    void onSshHostKeyPrompt((p) => setQueue((q) => [...q, p])).then((fn) => {
      un = fn;
    });
    return () => un?.();
  }, []);

  const current = queue[0];

  const answer = (accept: boolean) => {
    if (!current) return;
    void sshHostKeyRespond(current.promptId, accept).catch(() => {
      /* the connection gave up already; dropping the prompt is the right end */
    });
    setCopied(false);
    setQueue((q) => q.slice(1));
  };

  // Focus lands on Cancel, not on the accept button: the safe answer should be
  // the one a reflexive Enter produces.
  useEffect(() => {
    if (current) cancelRef.current?.focus();
  }, [current?.promptId]);

  useEffect(() => {
    if (!current) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        answer(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [current?.promptId]);

  if (!current) return null;

  const where =
    current.port === 22 ? current.host : `${current.host}:${current.port}`;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center bg-scrim-2"
      role="dialog"
      aria-modal="true"
      aria-labelledby="hostkey-title"
      onClick={() => answer(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="material-sheet mt-[12vh] w-[520px] max-w-[94vw] animate-sheet-in rounded-window p-5 shadow-sheet ring-1 ring-edge-2"
      >
        <span
          className="mb-4 flex h-10 w-10 items-center justify-center rounded-full bg-surface-2 text-status-warn"
          aria-hidden
        >
          <ShieldQuestion size={18} strokeWidth={1.9} />
        </span>

        <h2
          id="hostkey-title"
          className="font-display text-base font-semibold tracking-tight text-fg-base"
        >
          First time connecting to <span className="font-mono font-normal">{where}</span>
        </h2>
        <p className="mt-2 font-display text-sm leading-relaxed text-fg-muted">
          Check the fingerprint matches what the server's admin gave you. If it
          doesn't, cancel: someone may be intercepting the connection.
        </p>

        {/* The one thing worth reading. Selectable, monospaced, and given room,
            because the whole prompt is worthless if this is hard to compare. */}
        <div className="mt-4 rounded-xl bg-bg-base p-3">
          <div className="flex items-start gap-2">
            <code className="min-w-0 flex-1 select-all break-all font-mono text-sm leading-relaxed text-fg-base">
              {current.fingerprint}
            </code>
            <button
              onClick={() => {
                void navigator.clipboard.writeText(current.fingerprint).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1600);
                });
              }}
              aria-label="Copy fingerprint"
              title="Copy fingerprint"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-fg-subtle transition-all duration-200 ease-apple hover:bg-surface-2 hover:text-fg-base active:scale-90 focus-visible:outline-none focus-visible:shadow-focus"
            >
              {copied ? (
                <Check size={13} strokeWidth={2.2} className="text-status-ok" />
              ) : (
                <Copy size={13} strokeWidth={2} />
              )}
            </button>
          </div>
          <p className="mt-1.5 font-mono text-2xs text-fg-subtle">{current.algorithm}</p>
        </div>

        <p className="mt-3 font-display text-xs leading-relaxed text-fg-subtle">
          Arc saves it to <span className="font-mono">~/.ssh/known_hosts</span>, so your
          terminal trusts it too. If it ever changes, Arc won't connect and will tell you why.
        </p>

        <div className="mt-5 flex items-center justify-end gap-2">
          <Button
            ref={cancelRef}
            onClick={() => answer(false)}
            className="focus-visible:outline-none focus-visible:shadow-focus"
          >
            Cancel
          </Button>
          {/* Deliberately the quieter button: trusting should be a choice,
              not the reflex. */}
          <Button
            variant="ghost"
            onClick={() => answer(true)}
            className="focus-visible:outline-none focus-visible:shadow-focus"
          >
            It matches, connect
          </Button>
        </div>

        {queue.length > 1 && (
          <p className="mt-3 text-right font-display text-xs text-fg-subtle">
            {queue.length - 1} more waiting
          </p>
        )}
      </div>
    </div>
  );
}
