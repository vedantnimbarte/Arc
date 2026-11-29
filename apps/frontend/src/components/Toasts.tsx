import { Check, X, AlertCircle } from 'lucide-react';
import { useToasts } from '../state/toast';
import { cn } from '../lib/cn';

/**
 * The corner stack for `toast()` / `toastError()`. Newest at the bottom, so
 * the row nearest the cursor is the one that just fired.
 *
 * The live region is always mounted: one that appears together with its first
 * message often isn't announced. Errors carry role="alert" so they interrupt.
 *
 * ponytail: shares the bottom-right corner with UpdateToast, which sits one
 * layer below. A toast can cover the update card for its 2.4s life. Give the
 * stack an offset if that ever reads as a bug rather than as a queue.
 */
export function Toasts() {
  const toasts = useToasts((s) => s.toasts);
  const dismiss = useToasts((s) => s.dismiss);

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-4 right-4 z-[56] flex flex-col items-end gap-2"
    >
      {toasts.map((t) => {
        const error = t.tone === 'error';
        return (
          <div
            key={t.id}
            role={error ? 'alert' : 'status'}
            className={cn(
              'pointer-events-auto flex w-[320px] max-w-[70vw] animate-sheet-in items-start gap-2.5 rounded-squircle py-2.5 pl-3 pr-2 shadow-panel',
              error ? 'bg-bg-hover' : 'bg-bg-panel',
            )}
          >
            {error ? (
              <AlertCircle size={14} strokeWidth={2.2} className="mt-0.5 shrink-0 text-status-err" aria-hidden />
            ) : (
              <Check size={14} strokeWidth={2.4} className="mt-0.5 shrink-0 text-status-ok" aria-hidden />
            )}
            <span className="min-w-0 flex-1 break-words font-display text-sm text-fg-base">{t.text}</span>
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              aria-label="Dismiss"
              title="Dismiss"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-3 hover:text-fg-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <X size={12} strokeWidth={2.2} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
