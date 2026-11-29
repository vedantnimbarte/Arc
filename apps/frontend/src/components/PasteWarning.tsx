import { useEffect, useRef } from 'react';
import { AlertTriangle, ClipboardPaste, X } from 'lucide-react';
import { usePaste } from '../state/paste';
import { MOD_ENTER } from '../state/shortcuts';
import { useFocusTrap } from '../lib/focus';
import { Button } from './ui';

const PREVIEW_CAP = 4000;

/**
 * Confirmation gate for risky terminal pastes (Tier 1.4). Driven by the
 * `usePaste` store: the Terminal parks a paste here when `detectRiskyPaste`
 * flags it, and this dialog resolves the awaiting promise once the user
 * decides. Shift-paste bypasses this entirely (handled in Terminal).
 */
export function PasteWarning() {
  const pending = usePaste((s) => s.pending);
  const respond = usePaste((s) => s.respond);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, !!pending);

  // Esc cancels, ⌘/Ctrl+Enter confirms — Enter alone is deliberately inert so
  // a stray keypress can't run a flagged command.
  useEffect(() => {
    if (!pending) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        respond(false);
      } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        respond(true);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [pending, respond]);

  if (!pending) return null;

  const { text, flags } = pending;
  const preview = text.length > PREVIEW_CAP ? `${text.slice(0, PREVIEW_CAP)}\n…` : text;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center bg-scrim-2"
      onClick={() => respond(false)}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="paste-warning-title"
        onClick={(e) => e.stopPropagation()}
        className="material-sheet mt-[12vh] flex w-[560px] max-w-[92vw] animate-sheet-in flex-col overflow-hidden rounded-window shadow-sheet ring-1 ring-edge-2"
      >
        <div className="flex items-center justify-between border-b border-border-hairline px-4 py-2.5">
          <div id="paste-warning-title" className="flex items-center gap-2 font-display text-sm font-semibold tracking-tight text-fg-base">
            <AlertTriangle size={12} strokeWidth={2.1} className="text-status-warn" aria-hidden />
            Review paste before running
          </div>
          <button
            onClick={() => respond(false)}
            title="Cancel (esc)"
            aria-label="Cancel paste"
            className="rounded p-1 text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg-base"
          >
            <X size={11} strokeWidth={2.2} />
          </button>
        </div>

        {/* Flagged patterns */}
        <div className="flex flex-wrap gap-1.5 border-b border-border-hairline px-4 py-2.5">
          {flags.map((f, i) => (
            <span
              key={i}
              className="inline-flex items-center gap-1.5 rounded-md bg-status-warn/[0.12] px-2 py-1 font-display text-2xs font-medium text-status-warn ring-1 ring-status-warn/25"
              title={f.match || undefined}
            >
              {f.label}
              {f.match && (
                <code className="rounded bg-scrim-1 px-1 font-mono text-2xs text-status-warn/90">
                  {f.match.length > 40 ? `${f.match.slice(0, 40)}…` : f.match}
                </code>
              )}
            </span>
          ))}
        </div>

        {/* Content preview */}
        <div className="max-h-[40vh] overflow-auto bg-bg-base px-4 py-3">
          <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-fg-base/90">
            {preview}
          </pre>
        </div>

        <div className="flex items-center justify-between border-t border-border-hairline bg-bg-base px-4 py-2">
          <div className="font-display text-2xs text-fg-muted">
            shift-paste skips this check next time
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => respond(false)}>
              cancel
            </Button>
            <Button
              variant="warn"
              size="sm"
              icon={ClipboardPaste}
              onClick={() => respond(true)}
              title={`Paste anyway (${MOD_ENTER})`}
            >
              paste anyway
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
