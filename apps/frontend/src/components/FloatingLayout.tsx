import { useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { PanelLeftClose, PanelLeftOpen, Plus, X } from 'lucide-react';
import { useWorkspace, type PaneLeaf, type Tab } from '../state/workspace';
import { useSettings } from '../state/settings';
import { PaneLeafView } from './PaneLeafView';
import { PaneHeader, iconForKind } from './PaneHeader';
import { MoveIcon, WorkspaceFlyout } from './MoveToWorkspace';
import { rovingKeyDown } from '../lib/focus';
import { cn } from '../lib/cn';

/** Width of the window list. */
const LIST_W = 232;
/** Width of the hover preview — wide enough to read a terminal. */
const PREVIEW_W = 440;
/** `PaneHeader` is `h-10`; the main window's content area is its slot minus that. */
const HEADER_H = 40;

interface Props {
  leaf: PaneLeaf;
  hostsRef: React.MutableRefObject<Map<string, HTMLDivElement>>;
  stageRef: React.RefObject<HTMLDivElement>;
}

/** What tells two same-named windows apart: the folder a terminal is in, an
 *  editor's folder, a preview's address. */
export function windowSubtitle(tab: Pick<Tab, 'cwd' | 'filePath' | 'previewUrl'>): string | null {
  const last = (p: string) => p.split(/[\\/]+/).filter(Boolean).pop() ?? null;
  if (tab.filePath) {
    const parts = tab.filePath.split(/[\\/]+/).filter(Boolean);
    return parts.length > 1 ? parts[parts.length - 2]! : null;
  }
  if (tab.previewUrl) {
    try {
      return new URL(tab.previewUrl).host || null;
    } catch {
      return null;
    }
  }
  return tab.cwd ? last(tab.cwd) : null;
}

/**
 * Floating layout: the active window fills the main area, and a list on the
 * left names every window in the workspace (most recent first — the store
 * keeps `tabIds` in that order). Hovering or arrowing onto a row shows a live
 * preview beside the list; the list itself stays plain text so it reads at a
 * glance. Collapsed, it becomes a strip with one icon per window.
 */
export function FloatingLayout({ leaf, hostsRef, stageRef }: Props) {
  const gap = useSettings((s) => s.tileGap);
  const newTerminal = useWorkspace((s) => s.newTerminal);
  const [collapsed, setCollapsed] = useState(false);
  const [peek, setPeek] = useState<{ id: string; top: number } | null>(null);
  const listRef = useRef<HTMLElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const [main, setMain] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = slotRef.current;
    if (!el) return;
    const obs = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setMain({ w: Math.round(r.width), h: Math.max(0, Math.round(r.height) - HEADER_H) });
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const stack = leaf.tabIds;
  // No previews until the main window is measured: a 0×0 host crashes xterm.
  const measured = main.w > 0 && main.h > 0;

  const showPeek = (id: string, row: HTMLElement) => {
    if (id === leaf.activeTabId) return setPeek(null);
    setPeek({ id, top: row.getBoundingClientRect().top });
  };

  return (
    <div className="flex h-full w-full" style={{ gap }}>
      {stack.length > 1 &&
        (collapsed ? (
          <CollapsedStrip
            stack={stack}
            activeId={leaf.activeTabId}
            onExpand={() => setCollapsed(false)}
          />
        ) : (
          <aside
            ref={listRef}
            aria-label="Windows"
            className="flex min-h-0 shrink-0 flex-col overflow-hidden rounded-[10px] bg-bg-base"
            style={{ width: LIST_W }}
            onMouseLeave={() => setPeek(null)}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPeek(null);
            }}
          >
            <div className="flex h-10 shrink-0 items-center gap-2 pl-3 pr-1.5">
              <span className="font-display text-sm font-medium text-fg-base">Windows</span>
              <span className="font-display text-xs tabular-nums text-fg-muted">{stack.length}</span>
              <span className="flex-1" />
              <button
                type="button"
                onClick={() => {
                  setPeek(null);
                  setCollapsed(true);
                }}
                aria-label="Hide window list"
                title="Hide window list"
                className="flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg-base"
              >
                <PanelLeftClose size={15} strokeWidth={1.9} />
              </button>
            </div>

            <ul
              className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-1.5 pb-1.5 [scrollbar-width:thin]"
              onKeyDown={(e) => rovingKeyDown(e, '[data-window-row]', 'vertical')}
            >
              {stack.map((id) => (
                <WindowRow
                  key={id}
                  tabId={id}
                  current={id === leaf.activeTabId}
                  onPeek={(row) => showPeek(id, row)}
                />
              ))}
            </ul>

            <div className="shrink-0 px-1.5 pb-1.5">
              <button
                type="button"
                onClick={() => void newTerminal()}
                className="flex h-9 w-full items-center gap-2.5 rounded-md px-3 text-left font-display text-sm text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg-base"
              >
                <Plus size={15} strokeWidth={1.9} className="shrink-0" />
                New terminal
              </button>
            </div>
          </aside>
        ))}

      <div ref={slotRef} className="min-h-0 min-w-0 flex-1">
        <PaneLeafView
          paneId={leaf.id}
          hostsRef={hostsRef}
          stageRef={stageRef}
          header={<PaneHeader paneId={leaf.id} />}
        />
      </div>

      {peek && measured && !collapsed && listRef.current && (
        <PreviewFlyout
          tabId={peek.id}
          rowTop={peek.top}
          left={listRef.current.getBoundingClientRect().right + 8}
          main={main}
          hostsRef={hostsRef}
          stageRef={stageRef}
        />
      )}
    </div>
  );
}

const rowAction =
  'flex h-6 w-6 items-center justify-center rounded text-fg-muted hover:bg-surface-3 hover:text-fg-base';

function WindowRow({
  tabId,
  current,
  onPeek,
}: {
  tabId: string;
  current: boolean;
  onPeek: (row: HTMLElement) => void;
}) {
  const tab = useWorkspace((s) => s.tabs.find((t) => t.id === tabId));
  const running = useWorkspace((s) => !!s.tabRunning[tabId]);
  const setActive = useWorkspace((s) => s.setActive);
  const closeTab = useWorkspace((s) => s.closeTab);
  const [moveAnchor, setMoveAnchor] = useState<{ el: HTMLElement; kb: boolean } | null>(null);
  if (!tab) return null;
  const Icon = iconForKind(tab.kind);
  const sub = windowSubtitle(tab);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      // Keep focus in the list: move it to the neighbour before this row goes.
      const row = e.currentTarget.closest('li');
      const next = (row?.nextElementSibling ?? row?.previousElementSibling)?.querySelector<HTMLElement>(
        '[data-window-row]',
      );
      closeTab(tabId);
      next?.focus();
    }
  };

  return (
    <li className="group relative">
      <button
        type="button"
        data-window-row
        aria-current={current || undefined}
        tabIndex={current ? 0 : -1}
        onClick={() => setActive(tabId)}
        onMouseEnter={(e) => onPeek(e.currentTarget)}
        onFocus={(e) => onPeek(e.currentTarget)}
        onKeyDown={onKeyDown}
        className={cn(
          'relative flex h-9 w-full items-center gap-2.5 rounded-md pl-3 pr-16 text-left font-display text-sm transition-colors',
          current
            ? 'bg-bg-panel text-fg-base'
            : 'text-fg-muted hover:bg-surface-2 hover:text-fg-base',
        )}
      >
        {current && (
          <span aria-hidden className="absolute bottom-2 left-0 top-2 w-[2px] rounded-full bg-accent" />
        )}
        <Icon size={15} strokeWidth={1.9} className={cn('shrink-0', current && 'text-accent')} />
        <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
          <span className="truncate">{tab.title}</span>
          {sub && <span className="truncate text-xs text-fg-subtle">{sub}</span>}
        </span>
        {running && (
          <span
            aria-label="Running"
            className="h-1.5 w-1.5 shrink-0 rounded-full bg-status-ok animate-pulse-soft motion-reduce:animate-none"
          />
        )}
      </button>

      <div
        className={cn(
          'absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5 transition-opacity',
          moveAnchor ? 'opacity-100' : 'opacity-0 focus-within:opacity-100 group-hover:opacity-100',
        )}
      >
        <button
          type="button"
          onClick={(e) => {
            // `detail` is 0 for a keyboard-activated click.
            const next = { el: e.currentTarget, kb: e.detail === 0 };
            setMoveAnchor((a) => (a ? null : next));
          }}
          aria-label={`Move ${tab.title} to another workspace`}
          aria-haspopup="menu"
          aria-expanded={!!moveAnchor}
          title="Move to another workspace"
          className={rowAction}
        >
          <MoveIcon size={13} strokeWidth={2} />
        </button>
        <button
          type="button"
          onClick={() => closeTab(tabId)}
          aria-label={`Close ${tab.title}`}
          title="Close"
          className={rowAction}
        >
          <X size={13} strokeWidth={2.2} />
        </button>
      </div>

      {moveAnchor && (
        <WorkspaceFlyout
          anchorEl={moveAnchor.el}
          placement="below"
          tabId={tabId}
          focusFirst={moveAnchor.kb}
          onDismiss={(refocus) => {
            if (refocus) moveAnchor.el.focus();
            setMoveAnchor(null);
          }}
        />
      )}
    </li>
  );
}

/** A live, read-only look at a window before switching to it. The tab's real
 *  host is borrowed (terminals keep running, nothing refits — ResizeObserver
 *  ignores transforms) and handed back to the stage when the preview closes. */
function PreviewFlyout({
  tabId,
  rowTop,
  left,
  main,
  hostsRef,
  stageRef,
}: {
  tabId: string;
  rowTop: number;
  left: number;
  main: { w: number; h: number };
  hostsRef: React.MutableRefObject<Map<string, HTMLDivElement>>;
  stageRef: React.RefObject<HTMLDivElement>;
}) {
  const tab = useWorkspace((s) => s.tabs.find((t) => t.id === tabId));
  const bodyRef = useRef<HTMLDivElement>(null);
  const host = hostsRef.current.get(tabId) ?? null;
  const scale = PREVIEW_W / main.w;
  const bodyH = Math.round(main.h * scale);
  const totalH = bodyH + 36;

  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body || !host) return;
    body.appendChild(host);
    host.dispatchEvent(new CustomEvent('arc:host-shown'));
    return () => {
      if (host.parentElement !== body) return;
      stageRef.current?.appendChild(host);
      host.dispatchEvent(new CustomEvent('arc:host-hidden'));
    };
  }, [host, stageRef]);

  if (!tab) return null;
  const sub = windowSubtitle(tab);
  // Line the preview up with the row, but keep it on screen.
  const top = Math.max(8, Math.min(rowTop - 4, window.innerHeight - totalH - 8));

  return createPortal(
    <div
      aria-hidden
      className="pointer-events-none fixed z-40 overflow-hidden rounded-[10px] bg-bg-base shadow-sheet ring-1 ring-edge-2 animate-popover-in motion-reduce:animate-none"
      style={{ top, left, width: PREVIEW_W }}
    >
      <div className="flex h-9 items-center gap-2 px-3 font-display text-sm">
        <span className="truncate text-fg-base">{tab.title}</span>
        {sub && <span className="truncate text-xs text-fg-muted">{sub}</span>}
        <span className="ml-auto shrink-0 text-xs text-fg-muted">Click to open</span>
      </div>
      <div className="relative overflow-hidden" style={{ height: bodyH }}>
        <div
          ref={bodyRef}
          // `inert` keeps the preview's terminal/editor out of the tab order.
          {...{ inert: '' }}
          className="absolute left-0 top-0"
          style={{ width: main.w, height: main.h, transform: `scale(${scale})`, transformOrigin: '0 0' }}
        />
      </div>
    </div>,
    document.body,
  );
}

/** The list folded away: one icon per window, so switching is still one click. */
function CollapsedStrip({
  stack,
  activeId,
  onExpand,
}: {
  stack: string[];
  activeId: string | null;
  onExpand: () => void;
}) {
  const tabs = useWorkspace((s) => s.tabs);
  const setActive = useWorkspace((s) => s.setActive);
  return (
    <nav
      aria-label="Windows"
      className="flex w-11 shrink-0 flex-col items-center gap-1 rounded-[10px] bg-bg-base py-1.5"
      onKeyDown={(e) => rovingKeyDown(e, '[data-window-row]', 'vertical')}
    >
      <button
        type="button"
        onClick={onExpand}
        aria-label="Show window list"
        title="Show window list"
        className="flex h-8 w-8 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg-base"
      >
        <PanelLeftOpen size={15} strokeWidth={1.9} />
      </button>
      <span aria-hidden className="my-0.5 h-px w-5 bg-edge-1" />
      {stack.map((id) => {
        const tab = tabs.find((t) => t.id === id);
        if (!tab) return null;
        const Icon = iconForKind(tab.kind);
        const current = id === activeId;
        const sub = windowSubtitle(tab);
        const name = sub ? `${tab.title} (${sub})` : tab.title;
        return (
          <button
            key={id}
            type="button"
            data-window-row
            tabIndex={current ? 0 : -1}
            aria-current={current || undefined}
            aria-label={current ? `${name}, open` : `Go to ${name}`}
            title={name}
            onClick={() => setActive(id)}
            className={cn(
              'relative flex h-8 w-8 items-center justify-center rounded-md transition-colors',
              current ? 'bg-bg-panel text-accent' : 'text-fg-muted hover:bg-surface-2 hover:text-fg-base',
            )}
          >
            {current && (
              <span aria-hidden className="absolute -left-1.5 bottom-2 top-2 w-[2px] rounded-full bg-accent" />
            )}
            <Icon size={15} strokeWidth={1.9} />
          </button>
        );
      })}
    </nav>
  );
}
