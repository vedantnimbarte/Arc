import { useEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useConfirm } from '../state/confirm';
import { useFocusTrap } from '../lib/focus';
import { Button, Input, Textarea } from './ui';

/**
 * The single dialog behind `askConfirm` / `askText`. Renders in Arc's own
 * sheet material instead of dropping to the OS dialog the way
 * `window.confirm` did, so a destructive git action looks like part of the
 * app rather than an escape hatch out of it.
 */
export function ConfirmDialog() {
  const pending = useConfirm((s) => s.pending);
  const settle = useConfirm((s) => s.settle);

  const [text, setText] = useState('');
  const inputRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, !!pending);

  useEffect(() => {
    if (!pending) return;
    setText(pending.input?.value ?? '');
    // Land on the field when there is one, otherwise the affirmative button
    // — the same spot the native dialog focused, so Enter still commits.
    const t = setTimeout(() => {
      if (pending.input) {
        inputRef.current?.focus();
        inputRef.current?.select();
      } else {
        okRef.current?.focus();
      }
    }, 0);
    return () => clearTimeout(t);
  }, [pending]);

  if (!pending) return null;

  const { title, body, confirmLabel, destructive, input } = pending;
  const cancel = () => settle(null);
  const accept = () => {
    if (input && !text.trim()) return;
    settle(input ? text.trim() : '');
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center bg-scrim-2"
      onClick={cancel}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby={body ? 'confirm-dialog-body' : undefined}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          // Swallow both keys: an Escape that reached the pane behind this
          // would close that too, and Enter would re-trigger the caller.
          if (e.key === 'Escape') {
            e.stopPropagation();
            cancel();
          } else if (e.key === 'Enter') {
            e.stopPropagation();
            // A multi-line field keeps plain Enter for newlines; Ctrl/⌘+Enter commits.
            if (input?.multiline && !e.ctrlKey && !e.metaKey) return;
            e.preventDefault();
            accept();
          }
        }}
        className="material-sheet mt-[20vh] flex w-[420px] max-w-[92vw] animate-sheet-in flex-col overflow-hidden rounded-window shadow-sheet ring-1 ring-edge-2"
      >
        <div className="flex gap-3 px-4 pb-3 pt-4">
          {destructive && (
            <AlertTriangle
              size={15}
              strokeWidth={2}
              className="mt-px shrink-0 text-status-err"
              aria-hidden
            />
          )}
          <div className="flex min-w-0 flex-col gap-1">
            <div id="confirm-dialog-title" className="font-display text-sm font-medium tracking-tight text-fg-base">
              {title}
            </div>
            {body && (
              <p id="confirm-dialog-body" className="m-0 font-display text-xs leading-relaxed text-fg-muted">{body}</p>
            )}
          </div>
        </div>

        {input && (
          <label className="flex flex-col gap-1 px-4 pb-4">
            <span className="font-display text-xs text-fg-muted">
              {input.label}
            </span>
            {input.multiline ? (
              <Textarea
                ref={inputRef}
                mono
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={input.placeholder}
                rows={8}
              />
            ) : (
              <Input
                ref={inputRef}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={input.placeholder}
              />
            )}
          </label>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-border-hairline bg-bg-base px-4 py-2">
          <Button variant="ghost" size="sm" onClick={cancel}>
            cancel
          </Button>
          <Button
            ref={okRef}
            variant={destructive ? 'danger' : 'primary'}
            size="sm"
            onClick={accept}
            disabled={!!input && !text.trim()}
          >
            {confirmLabel ?? 'confirm'}
          </Button>
        </div>
      </div>
    </div>
  );
}
