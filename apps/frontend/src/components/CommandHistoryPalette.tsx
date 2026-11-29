import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, History, Search } from 'lucide-react';
import {
  isTauri,
  ptyWrite,
  sessionCommandsRecent,
  type CommandRecord,
} from '../lib/tauri';
import { useWorkspace } from '../state/workspace';
import { cn } from '../lib/cn';
import { useFocusTrap } from '../lib/focus';

interface Props {
  open: boolean;
  onClose: () => void;
}

/**
 * Ctrl+R command-history palette. Modeled on bash's reverse-i-search but
 * surfaced as a centered floating panel (closer to VS Code's command
 * palette UX). Selecting a row writes it into the active terminal — no
 * auto-execute, so the user can edit before pressing Enter themselves.
 */
export function CommandHistoryPalette({ open, onClose }: Props) {
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<CommandRecord[]>([]);
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  useFocusTrap(dialogRef, open);

  // Refetch on open + on every keystroke. The query is debounced lightly
  // so a fast typer doesn't slam SQLite.
  useEffect(() => {
    if (!open) return;
    if (!isTauri) {
      setRows([]);
      return;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      void sessionCommandsRecent(60, query.trim() || null)
        .then((r) => {
          if (!cancelled) {
            setRows(r);
            setSelected(0);
          }
        })
        .catch(() => {
          if (!cancelled) setRows([]);
        });
    }, 80);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [open, query]);

  // Focus the input when the palette opens.
  useEffect(() => {
    if (open) {
      // requestAnimationFrame so the input is mounted before focusing.
      requestAnimationFrame(() => inputRef.current?.focus());
    } else {
      setQuery('');
      setSelected(0);
    }
  }, [open]);

  const pickInto = useCallback(
    async (cmd: string) => {
      const { tabs, activeTabId } = useWorkspace.getState();
      const active = tabs.find((t) => t.id === activeTabId);
      onClose();
      if (!active?.ptyId) return;
      try {
        await ptyWrite(active.ptyId, cmd);
      } catch {
        /* terminal closing */
      }
    },
    [onClose],
  );

  const visible = useMemo(() => rows.slice(0, 60), [rows]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const pick = visible[selected];
      if (pick) void pickInto(pick.command);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelected((s) => Math.min(s + 1, visible.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelected((s) => Math.max(s - 1, 0));
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-scrim-2 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Command history"
        onClick={(e) => e.stopPropagation()}
        className="material-sheet mt-[14vh] flex w-[640px] max-w-[92vw] animate-sheet-in flex-col overflow-hidden rounded-window shadow-sheet ring-1 ring-edge-2"
      >
        <div className="flex items-center gap-2 border-b border-border-hairline px-3.5 py-2.5">
          <History size={13} strokeWidth={2.1} className="text-fg-subtle" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={visible.length ? `${listId}-${selected}` : undefined}
            aria-label="Search command history"
            placeholder="Search command history…"
            className="flex-1 bg-transparent font-display text-base text-fg-base placeholder:text-fg-muted focus:outline-none"
            autoComplete="off"
            spellCheck={false}
          />
          <kbd className="font-mono text-2xs text-fg-muted">esc</kbd>
        </div>

        <div id={listId} role="listbox" aria-label="Command history" className="max-h-[420px] overflow-y-auto py-1">
          {visible.length === 0 && (
            <div className="flex items-center justify-center gap-1.5 px-4 py-6 font-display text-xs text-fg-muted">
              {isTauri ? (
                <>
                  <Search size={11} strokeWidth={2} />
                  {query ? `No commands match “${query}”` : 'No commands run yet'}
                </>
              ) : (
                'Command history is only available in the desktop app'
              )}
            </div>
          )}
          {visible.map((row, idx) => (
            <button
              key={row.id}
              id={`${listId}-${idx}`}
              role="option"
              aria-selected={idx === selected}
              tabIndex={-1}
              onMouseEnter={() => setSelected(idx)}
              onClick={() => void pickInto(row.command)}
              className={cn(
                'flex w-full items-start gap-2.5 px-3.5 py-1.5 text-left transition-colors',
                idx === selected
                  ? 'bg-accent-soft ring-1 ring-inset ring-border-strong'
                  : 'hover:bg-surface-1',
              )}
            >
              <span className="mt-0.5 w-[42px] shrink-0 truncate font-mono text-2xs text-fg-muted">
                {formatAge(row.started_at)}
              </span>
              <span className="min-w-0 flex-1 truncate font-mono text-sm text-fg-base/90">
                {row.command}
              </span>
              {idx === selected && (
                <CornerDownLeft size={11} strokeWidth={2.1} className="mt-1 shrink-0 text-fg-muted" />
              )}
            </button>
          ))}
        </div>

        <div className="flex items-center justify-between border-t border-border-hairline px-3.5 py-1.5 font-display text-2xs text-fg-muted">
          <span>
            <kbd className="font-mono">↑↓</kbd> select · <kbd className="font-mono">return</kbd> paste · <kbd className="font-mono">esc</kbd> close
          </span>
          <span className="tabular-nums">{visible.length} commands</span>
        </div>
      </div>
    </div>
  );
}

/** "5s", "12m", "3h", "2d" — short relative time markers. */
function formatAge(unixMs: number): string {
  const delta = Math.max(0, Date.now() - unixMs);
  const s = Math.floor(delta / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  return `${d}d`;
}
