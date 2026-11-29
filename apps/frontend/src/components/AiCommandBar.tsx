import { useEffect, useRef, useState } from 'react';
import { CircleAlert, CornerDownLeft, Loader2, Sparkles, X } from 'lucide-react';
import { AiError, explainFailure, suggestCommand, type FailureExplanation } from '../lib/ai';
import { useAi } from '../state/ai';
import { Button, ErrorNote } from './ui';
import { useFocusTrap } from '../lib/focus';

interface Props {
  /** Tab whose shell the command lands in. */
  sessionKey: string;
  shell: string | null;
  cwd: string | null;
  /** Puts `command` on the shell's input line. Never runs it. */
  onInsert: (command: string) => void;
}

/**
 * Natural-language command bar for a terminal tab (Cmd/Ctrl+K).
 *
 * Suggests, never executes: the command is shown for review and, on accept,
 * typed onto the shell's input line without a trailing newline. Pressing Enter
 * is the user's own decision — which is also why this deliberately skips the
 * risky-paste gate (`detectRiskyPaste`), whose job is to interpose review that
 * this bar already performs.
 */
export function AiCommandBar({ sessionKey, shell, cwd, onInsert }: Props) {
  const close = useAi((s) => s.close);
  const ref = useRef<HTMLDivElement>(null);
  const [request, setRequest] = useState('');
  const [command, setCommand] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // An AiError already reads as a sentence; anything else goes through ErrorNote.
  const [error, setError] = useState<unknown>(null);
  const failure = useAi((s) => s.failures[sessionKey] ?? null);
  const clearFailure = useAi((s) => s.clearFailure);
  const [explanation, setExplanation] = useState<FailureExplanation | null>(null);

  // Lands on the request field, keeps Tab inside the bar, and gives focus
  // back to the terminal when it closes.
  useFocusTrap(ref);

  // Reset when the bar is reopened on a different tab.
  useEffect(() => {
    setRequest('');
    setCommand(null);
    setError(null);
    setExplanation(null);
  }, [sessionKey]);

  const ask = async () => {
    const trimmed = request.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    setCommand(null);
    setExplanation(null);
    try {
      setCommand(await suggestCommand(trimmed, { shell, cwd }));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const explain = async () => {
    if (!failure || busy) return;
    setBusy(true);
    setError(null);
    setCommand(null);
    try {
      setExplanation(await explainFailure(failure, { shell, cwd }));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  /** The command to hand back: a suggestion, or an explained fix. */
  const insertable = command ?? explanation?.fix ?? null;

  const accept = () => {
    if (!insertable) return;
    onInsert(insertable);
    // The failure has been acted on; don't keep offering to explain it.
    if (explanation) clearFailure(sessionKey);
    close();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
      // Only from the field: Enter on a button keeps meaning "press it".
      e.preventDefault();
      // Enter asks, then Enter accepts — so a suggestion is always seen before
      // it can reach the shell.
      if (insertable) accept();
      else void ask();
    }
  };

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Suggest a command"
      tabIndex={-1}
      className="material-sheet absolute inset-x-4 top-4 z-30 animate-sheet-in overflow-hidden motion-reduce:animate-none rounded-window shadow-sheet ring-1 ring-edge-2"
      onKeyDown={onKeyDown}
    >
      <div className="flex items-center gap-2 px-3 py-2">
        <Sparkles size={12} strokeWidth={2.1} className="shrink-0 text-accent" aria-hidden />
        <input
          value={request}
          aria-label="Describe the command you want"
          onChange={(e) => {
            setRequest(e.target.value);
            setCommand(null);
          }}
          placeholder="Describe the command you want…"
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent font-display text-sm text-fg-base placeholder:text-fg-subtle focus:outline-none"
        />
        {busy && (
          <Loader2
            size={12}
            strokeWidth={2.2}
            aria-hidden
            className="animate-spin text-fg-muted motion-reduce:animate-none"
          />
        )}
        <button
          onClick={close}
          aria-label="Close"
          title="Close (Esc)"
          className="rounded p-1 text-fg-subtle transition-colors hover:bg-surface-2 hover:text-fg-base"
        >
          <X size={11} strokeWidth={2.2} aria-hidden />
        </button>
      </div>
      <span role="status" className="sr-only">
        {busy ? 'Thinking' : command ? 'Suggestion ready' : explanation ? 'Explanation ready' : ''}
      </span>

      {/* The last command in this tab failed, and the shell already told us
          what it was and what it printed. Offer that rather than making the
          user describe a failure they are looking at. */}
      {failure && !explanation && !command && error == null && (
        <button
          onClick={() => void explain()}
          disabled={busy}
          className="flex w-full items-center gap-2 bg-surface-1 px-3 py-2 text-left transition-colors hover:bg-bg-hover disabled:opacity-50"
        >
          <CircleAlert size={11} strokeWidth={2.2} className="shrink-0 text-status-err" aria-hidden />
          <span className="min-w-0 flex-1 truncate font-display text-xs text-fg-base">
            Explain why{' '}
            <code className="font-mono text-fg-base">{failure.command}</code> failed
          </span>
          <span className="shrink-0 font-display text-2xs text-fg-muted">
            exit code {failure.exitCode}
          </span>
        </button>
      )}

      {(command || error != null || explanation) && (
        <div className="bg-bg-base px-3 py-2.5">
          {error != null ? (
            <ErrorNote error={error} message={error instanceof AiError ? error.message : undefined} />
          ) : explanation ? (
            <>
              <p className="whitespace-pre-wrap font-display text-xs leading-relaxed text-fg-base">
                {explanation.explanation}
              </p>
              {explanation.fix && (
                <pre className="mt-2 whitespace-pre-wrap break-words rounded bg-surface-1 px-2 py-1.5 font-mono text-xs leading-relaxed text-fg-base">
                  {explanation.fix}
                </pre>
              )}
            </>
          ) : (
            <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-fg-base">
              {command}
            </pre>
          )}
        </div>
      )}

      <div className="flex items-center justify-between bg-bg-chrome px-3 py-1.5">
        <span className="font-display text-2xs text-fg-muted">
          {insertable
            ? 'Nothing runs until you press Enter in the terminal.'
            : explanation
              ? 'No single command fixes this one.'
              : 'Suggests a command for you to check. It never runs anything.'}
        </span>
        {insertable && (
          <Button variant="primary" size="sm" icon={CornerDownLeft} onClick={accept}>
            Put in terminal
          </Button>
        )}
      </div>
    </div>
  );
}
