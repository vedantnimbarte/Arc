import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Bot, X } from 'lucide-react';
import { useWorkspace } from '../state/workspace';
import { Button } from './ui';
import { useFocusTrap } from '../lib/focus';

/**
 * Collects the one argument Wingman's pilot/headless modes need before
 * launching. Opened via `useWorkspace.launchWingman('pilot' | 'headless')`,
 * which sets `wingmanPrompt`; submit hands the text to `confirmWingmanPrompt`,
 * which spawns the terminal tab (`wingman pilot run <goal>` or
 * `wingman --print <message>`).
 */
export function WingmanPromptDialog() {
  const prompt = useWorkspace((s) => s.wingmanPrompt);
  const confirm = useWorkspace((s) => s.confirmWingmanPrompt);
  const cancel = useWorkspace((s) => s.cancelWingmanPrompt);

  const [text, setText] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  // Tab stays inside, and focus goes back to the launcher on close.
  useFocusTrap(dialogRef, !!prompt);

  useEffect(() => {
    if (!prompt) return;
    setText('');
    const t = setTimeout(() => inputRef.current?.focus(), 0);
    return () => clearTimeout(t);
  }, [prompt]);

  if (!prompt) return null;

  const isPilot = prompt.mode === 'pilot';
  const title = isPilot ? 'Give Wingman a goal' : 'Ask Wingman once';
  // Plain words for "pilot" and "headless": what happens after you press Start.
  const hint = isPilot
    ? 'Wingman pilot: give it a goal and it works through the steps on its own, in a new terminal tab.'
    : 'Wingman answers one message in a new terminal tab, then stops. No back-and-forth.';
  const label = isPilot ? 'Goal' : 'Message';
  const placeholder = isPilot
    ? 'For example: add pagination to the users list and open a pull request'
    : 'Ask Wingman a question…';

  const submit = () => void confirm(text);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-scrim-2"
      onClick={cancel}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="wingman-prompt-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            cancel();
          }
        }}
        className="material-sheet mt-[18vh] flex w-[520px] max-w-[92vw] animate-sheet-in flex-col motion-reduce:animate-none overflow-hidden rounded-window shadow-sheet ring-1 ring-edge-2"
      >
        <div className="flex items-center justify-between px-4 pt-3">
          <div
            id="wingman-prompt-title"
            className="flex items-center gap-2 font-display text-sm font-medium tracking-tight text-fg-base"
          >
            <Bot size={13} strokeWidth={2} className="text-fg-subtle" aria-hidden />
            {title}
          </div>
          <button
            onClick={cancel}
            aria-label="Close"
            title="Close (Esc)"
            className="rounded p-1 text-fg-subtle transition-colors hover:bg-surface-2 hover:text-fg-base"
          >
            <X size={11} strokeWidth={2.2} aria-hidden />
          </button>
        </div>

        <div className="flex flex-col gap-3 px-4 py-3">
          <p className="font-display text-xs leading-relaxed text-fg-muted">{hint}</p>
          <label className="flex flex-col gap-1">
            <span className="font-display text-xs text-fg-muted">
              {label}
            </span>
            <textarea
              ref={inputRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                // Enter submits; Shift+Enter inserts a newline.
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
              rows={3}
              placeholder={placeholder}
              className="min-w-0 flex-1 resize-none rounded-md bg-bg-base px-2.5 py-1.5 font-display text-sm text-fg-base placeholder:text-fg-subtle focus:outline-none focus:ring-1 focus:ring-accent/50"
            />
          </label>
        </div>

        <div className="flex items-center justify-end gap-2 bg-bg-chrome px-4 py-2">
          <Button size="sm" variant="ghost" onClick={cancel}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" onClick={submit} disabled={!text.trim()}>
            Start
            <ArrowRight size={11} strokeWidth={2.4} aria-hidden />
          </Button>
        </div>
      </div>
    </div>
  );
}
