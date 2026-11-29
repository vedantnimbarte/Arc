import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Command as CommandIcon, Search } from 'lucide-react';
import { cn } from '../lib/cn';
import { useFocusTrap } from '../lib/focus';
import {
  browseList,
  loadRecentCommands,
  recordRecentCommand,
  scoreAction,
  useCommands,
  type CommandAction,
} from '../state/commands';
import { withAskAiFallback } from '../lib/askAi';
import { sendToAgent } from '../lib/sendToAgent';

interface Props {
  open: boolean;
  onClose: () => void;
}

/**
 * Unified ⌘K command palette. Every feature registers actions into the
 * `useCommands` store; this component just renders + filters whatever is
 * currently registered. Different from `CommandHistoryPalette` (⌃R), which
 * surfaces shell command history.
 */
export function CommandPalette({ open, onClose }: Props) {
  const actions = useCommands((s) => s.actions);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  useFocusTrap(dialogRef, open);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => inputRef.current?.focus());
    } else {
      setQuery('');
      setSelected(0);
    }
  }, [open]);

  // Read once per opening: running a command closes the palette, so the list
  // can't go stale while it's on screen.
  const recentIds = useMemo(() => (open ? loadRecentCommands() : []), [open]);

  // With no query the palette is a short menu (recent, suggested, then
  // everything by group); with one it's a flat ranked list.
  const { visible, sections } = useMemo(() => {
    const all = Array.from(actions.values()).filter((a) => !a.when || a.when());
    if (!query.trim()) return browseList(all, recentIds);
    const matches = all
      .map((a) => [a, scoreAction(a, query)] as const)
      .filter(([, s]) => s >= 0)
      .sort((a, b) => b[1] - a[1])
      .map(([a]) => a);
    return {
      visible: withAskAiFallback(matches, query, (prompt) => sendToAgent(prompt, 'Ask AI prompt')),
      sections: null,
    };
  }, [actions, query, recentIds]);

  // Clamp the selected index whenever the visible list shrinks.
  useEffect(() => {
    if (selected >= visible.length) setSelected(Math.max(0, visible.length - 1));
  }, [visible.length, selected]);

  // Keep the selected row in view as the user arrow-keys through results.
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const node = list.querySelector<HTMLElement>(`[data-row="${selected}"]`);
    node?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const pick = async (action: CommandAction) => {
    onClose();
    // Only registered commands: the Ask AI fallback is rebuilt per query.
    if (actions.has(action.id)) recordRecentCommand(action.id);
    if (action.when && !action.when()) return;
    try {
      await action.run();
    } catch (err) {
      console.error(`[commands] ${action.id} failed:`, err);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const action = visible[selected];
      if (action) void pick(action);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelected((s) => Math.min(s + 1, visible.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelected((s) => Math.max(s - 1, 0));
    }
  };

  if (!open) return null;

  // Headers only when browsing — when filtering they'd shuffle distractingly.
  const groupedRows: Array<{ kind: 'header'; label: string } | { kind: 'row'; action: CommandAction; index: number }> = [];
  visible.forEach((action, index) => {
    const label = sections?.[index];
    if (label && label !== sections?.[index - 1]) groupedRows.push({ kind: 'header', label });
    groupedRows.push({ kind: 'row', action, index });
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-scrim-2 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onClick={(e) => e.stopPropagation()}
        className="material-sheet mt-[14vh] flex w-[640px] max-w-[92vw] animate-sheet-in flex-col overflow-hidden rounded-window shadow-sheet ring-1 ring-edge-2"
      >
        <div className="flex items-center gap-2 border-b border-border-hairline px-3.5 py-2.5">
          <CommandIcon size={13} strokeWidth={2.1} className="text-fg-subtle" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelected(0);
            }}
            onKeyDown={onKeyDown}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={visible.length ? `${listId}-${selected}` : undefined}
            aria-label="Run a command"
            placeholder="Run a command…"
            className="flex-1 bg-transparent font-display text-base text-fg-base placeholder:text-fg-muted focus:outline-none"
            autoComplete="off"
            spellCheck={false}
          />
          <kbd className="font-mono text-2xs text-fg-muted">esc</kbd>
        </div>

        <div ref={listRef} id={listId} role="listbox" aria-label="Commands" className="max-h-[420px] overflow-y-auto py-1">
          {visible.length === 0 && (
            <div className="flex items-center justify-center gap-1.5 px-4 py-6 font-display text-xs text-fg-muted">
              <Search size={11} strokeWidth={2} />
              {query ? `No commands match “${query}”` : 'No commands yet'}
            </div>
          )}

          {groupedRows.map((entry, i) => {
            if (entry.kind === 'header') {
              return (
                <div
                  key={`h-${entry.label}-${i}`}
                  className="px-3.5 pb-0.5 pt-2 font-display text-xs font-medium text-fg-muted"
                >
                  {entry.label}
                </div>
              );
            }
            const { action, index } = entry;
            const Icon = action.icon;
            const isSelected = index === selected;
            return (
              <button
                key={action.id}
                data-row={index}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === selected}
                tabIndex={-1}
                onMouseEnter={() => setSelected(index)}
                onClick={() => void pick(action)}
                className={cn(
                  'flex w-full items-center gap-2.5 px-3.5 py-1.5 text-left transition-colors',
                  isSelected
                    ? 'bg-accent-soft ring-1 ring-inset ring-border-strong'
                    : 'hover:bg-surface-1',
                )}
              >
                {Icon ? (
                  <Icon size={12} strokeWidth={2.1} className="shrink-0 text-fg-muted" />
                ) : (
                  <span className="w-3 shrink-0" />
                )}
                <span className="flex min-w-0 flex-1 items-baseline gap-2 truncate">
                  <span className="shrink-0 font-display text-sm text-fg-base/90">
                    {action.title}
                  </span>
                  {action.description && (
                    <span className="truncate font-display text-2xs text-fg-muted">
                      {action.description}
                    </span>
                  )}
                </span>
                {action.shortcut && (
                  <kbd className="shrink-0 font-mono text-2xs text-fg-muted">
                    {action.shortcut}
                  </kbd>
                )}
                {isSelected && (
                  <CornerDownLeft size={11} strokeWidth={2.1} className="shrink-0 text-fg-muted" />
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between border-t border-border-hairline px-3.5 py-1.5 font-display text-2xs text-fg-muted">
          <span>
            <kbd className="font-mono">↑↓</kbd> select · <kbd className="font-mono">return</kbd> run · <kbd className="font-mono">esc</kbd> close
          </span>
          <span className="tabular-nums">{visible.length} commands</span>
        </div>
      </div>
    </div>
  );
}
