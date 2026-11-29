import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ChevronRight,
  Maximize2,
  Minimize2,
  PanelBottom,
  PanelRight,
  X,
  type LucideIcon,
} from 'lucide-react';
import { findLeaf, useWorkspace, type Tab, type TabGroup } from '../state/workspace';
import { cn } from '../lib/cn';
import { tablistKeyDown } from '../lib/focus';
import { TabContextMenu, type GroupOption } from './TabContextMenu';
import { MoveIcon, WorkspaceFlyout } from './MoveToWorkspace';
import { TabGroupMenu } from './TabGroupMenu';
import { groupColorTokens, type GroupColorTokens } from '../lib/tabGroups';
import { Tooltip } from './Tooltip';
import { AgentQueueButton } from './AgentQueue';
import { iconForKind } from './PaneHeader';

interface Props {
  paneId: string;
  /** Visual variant. `leaf` (default) is the per-pane strip with a border
   *  and chrome backdrop. `topbar` is a transparent inline strip used when
   *  the tabs live in the application toolbar. */
  variant?: 'leaf' | 'topbar';
}

/** One render unit in the strip: either a free tab or a run of tabs that
 *  share a group (always contiguous thanks to the store's normalization). */
type Segment =
  | { type: 'tab'; tab: Tab }
  | { type: 'group'; group: TabGroup; members: Tab[] };

/**
 * Per-pane tab strip — renders only the tabs that live in `paneId`'s leaf.
 * Click activates; the X closes; right-click opens the context menu with
 * Rename / Duplicate / grouping / Close. Tabs that belong to a group are
 * wrapped in a collapsible colour-coded container (Chrome-style grouping).
 * The strip opts out of the Tauri window-drag region so dragging a tab won't
 * drag the window.
 */
export function PaneTabStrip({ paneId, variant = 'leaf' }: Props) {
  const leaf = useWorkspace((s) => findLeaf(s.layout, paneId));
  const tabs = useWorkspace((s) => s.tabs);
  const tabGroups = useWorkspace((s) => s.tabGroups);
  const tabDirty = useWorkspace((s) => s.tabDirty);
  const setActive = useWorkspace((s) => s.setActive);
  const closeTab = useWorkspace((s) => s.closeTab);
  const renameTab = useWorkspace((s) => s.renameTab);
  const openFile = useWorkspace((s) => s.openFile);
  const newTerminal = useWorkspace((s) => s.newTerminal);
  const setFocusedPane = useWorkspace((s) => s.setFocusedPane);
  const focusedPaneId = useWorkspace((s) => s.focusedPaneId);
  const groupTabs = useWorkspace((s) => s.groupTabs);
  const addTabToGroup = useWorkspace((s) => s.addTabToGroup);
  const removeTabFromGroup = useWorkspace((s) => s.removeTabFromGroup);
  const toggleGroupCollapsed = useWorkspace((s) => s.toggleGroupCollapsed);
  const splitPane = useWorkspace((s) => s.splitPane);
  const toggleMaximizePane = useWorkspace((s) => s.toggleMaximizePane);
  const isMaximized = useWorkspace((s) => s.maximizedPaneId === paneId);

  const [moveFor, setMoveFor] = useState<{ tabId: string; el: HTMLElement; kb: boolean } | null>(null);
  const [contextMenu, setContextMenu] = useState<{ tabId: string; x: number; y: number } | null>(
    null,
  );
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null);
  const [groupMenu, setGroupMenu] = useState<{ groupId: string; x: number; y: number } | null>(
    null,
  );

  if (!leaf) return null;
  const isFocused = paneId === focusedPaneId;

  const requestClose = (id: string, title: string) => {
    // Every tab is closable, the last one included; the workspace falls back
    // to the launcher once it empties.
    if (tabDirty[id]) {
      const ok = window.confirm(`"${title}" has unsaved changes. Discard them?`);
      if (!ok) return;
    }
    closeTab(id);
  };

  const duplicate = (id: string) => {
    const tab = tabs.find((t) => t.id === id);
    if (!tab) return;
    if (tab.kind === 'editor' && tab.filePath) {
      openFile(tab.filePath, tab.title, { forceNew: true });
      return;
    }
    if (tab.kind === 'preview') {
      useWorkspace.getState().openPreview(tab.previewUrl);
      return;
    }
    // Terminal: spawn a fresh shell with the same shellOverride. We use
    // `newTerminal` so the new tab inherits the standard setup (root reset,
    // unique id) — losing `shellOverride` would defeat the duplicate, so
    // pass it through explicitly.
    void newTerminal({ title: tab.title, shellOverride: tab.shellOverride });
  };

  // ─── Build the render segments from the leaf's ordered tab ids ──────────
  const tabById = new Map(tabs.map((t) => [t.id, t]));
  const groupById = new Map(tabGroups.map((g) => [g.id, g]));
  const segments: Segment[] = [];
  for (const id of leaf.tabIds) {
    const tab = tabById.get(id);
    if (!tab) continue;
    const group = tab.groupId ? groupById.get(tab.groupId) : undefined;
    if (!group) {
      segments.push({ type: 'tab', tab });
      continue;
    }
    const last = segments[segments.length - 1];
    if (last && last.type === 'group' && last.group.id === group.id) {
      last.members.push(tab);
    } else {
      segments.push({ type: 'group', group, members: [tab] });
    }
  }

  /** Groups in this leaf a given tab could be moved into (excludes its own). */
  const groupOptionsFor = (tabId: string): GroupOption[] => {
    const tab = tabById.get(tabId);
    const seen = new Set<string>();
    const out: GroupOption[] = [];
    for (const id of leaf.tabIds) {
      const gid = tabById.get(id)?.groupId;
      if (!gid || gid === tab?.groupId || seen.has(gid)) continue;
      const g = groupById.get(gid);
      if (!g) continue;
      seen.add(gid);
      out.push({ id: g.id, name: g.name, color: g.color });
    }
    return out;
  };

  // ─── The tab pill ───────────────────────────────────────────────────────
  const renderPill = (tab: Tab, groupTokens?: GroupColorTokens) => {
    const tabId = tab.id;
    const isActive = tabId === leaf.activeTabId;
    const Icon = iconForKind(tab.kind);
    const dirty = !!tabDirty[tabId];
    const isRenaming = renamingTabId === tabId;
    // Active member of a group → tint with the group hue instead of the
    // neutral white wash, so the selection reads as "inside this group".
    const groupActive = isActive && isFocused && !!groupTokens;

    return (
      <div
        key={tabId}
        draggable
        onDragStart={(e) => {
          // Payload: tabId + the leaf the drag originated in. The drop target
          // uses `arc/tab` as the discriminator in `dataTransfer.types`.
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('arc/tab', JSON.stringify({ tabId, sourcePaneId: paneId }));
          (e.currentTarget as HTMLElement).dataset.dragging = '1';
        }}
        onDragEnd={(e) => {
          delete (e.currentTarget as HTMLElement).dataset.dragging;
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setFocusedPane(paneId);
          setActive(tabId);
          setContextMenu({ tabId, x: e.clientX, y: e.clientY });
        }}
        className="group/tab relative shrink-0 data-[dragging=1]:opacity-40"
      >
        {isRenaming ? (
          <RenameInput
            initial={tab.title}
            onCommit={(value) => {
              const trimmed = value.trim();
              if (trimmed) renameTab(tabId, trimmed);
              setRenamingTabId(null);
            }}
            onCancel={() => setRenamingTabId(null)}
          />
        ) : (
          <button
            role="tab"
            aria-selected={isActive}
            // Roving: the active tab is the strip's one Tab stop; arrows walk the rest.
            tabIndex={isActive ? 0 : -1}
            onClick={() => {
              setFocusedPane(paneId);
              setActive(tabId);
            }}
            onDoubleClick={() => setRenamingTabId(tabId)}
            style={
              groupActive
                ? {
                    background: groupTokens!.activeBg,
                    boxShadow: `inset 0 0 0 1px ${groupTokens!.wrapBorder}`,
                  }
                : undefined
            }
            data-active={isActive ? '1' : undefined}
            className={cn(
              'arc-tab flex h-[34px] min-w-[124px] max-w-[228px] items-center gap-2.5 rounded-lg px-3',
              'font-display text-[13px] font-medium tracking-tight transition-all duration-150 ease-apple',
              // The group tint is an inline box-shadow, which would hide the ring.
              groupActive && 'focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent',
              groupActive
                ? 'text-fg-base'
                : isActive
                  ? isFocused
                    ? 'bg-surface-3 text-fg-base shadow-control'
                    : 'bg-surface-2 text-fg-base/90'
                  : 'text-fg-muted hover:bg-surface-2 hover:text-fg-base/90',
            )}
          >
            <Icon
              size={14}
              strokeWidth={2}
              style={groupActive ? { color: groupTokens!.text } : undefined}
              className={cn(
                'shrink-0 transition-colors',
                !groupActive && (isActive && isFocused ? 'text-accent-bright' : 'text-fg-subtle'),
              )}
            />
            <span className="flex-1 truncate text-left">{tab.title}</span>
            {/* Prompt queue — agent tabs only; renders nothing otherwise. */}
            <AgentQueueButton tab={tab} className="-mr-1.5" />
            {/* Move to workspace. Shown on the active tab, and on hover for the rest. */}
            <span
              role="button"
              tabIndex={0}
              aria-label="Move to workspace"
              title="Move to workspace"
              aria-haspopup="menu"
              aria-expanded={moveFor?.tabId === tabId}
              onClick={(e) => {
                e.stopPropagation();
                setFocusedPane(paneId);
                setActive(tabId);
                // `detail` is 0 for a keyboard-activated click.
                const next = { tabId, el: e.currentTarget as HTMLElement, kb: e.detail === 0 };
                setMoveFor((m) => (m?.tabId === tabId ? null : next));
              }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                e.preventDefault();
                e.stopPropagation();
                (e.currentTarget as HTMLElement).click();
              }}
              className={cn(
                '-mr-1.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full text-fg-subtle',
                'transition-all duration-150 hover:bg-surface-3 hover:text-fg-base focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/85',
                isActive || moveFor?.tabId === tabId ? 'opacity-100' : 'opacity-0 group-hover/tab:opacity-100',
              )}
            >
              <MoveIcon size={11} strokeWidth={2.4} />
            </span>
            {/* Close is always offered now, so the old "dirty dot only" branch
                for an unclosable last tab is gone — this control already shows
                the dot and swaps it for an X on hover. */}
            <span
              role="button"
              tabIndex={0}
              aria-label={dirty ? `Close ${tab.title} (unsaved changes)` : `Close ${tab.title}`}
              onClick={(e) => {
                e.stopPropagation();
                requestClose(tabId, tab.title);
              }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                e.preventDefault();
                e.stopPropagation();
                requestClose(tabId, tab.title);
              }}
              className={cn(
                'relative -mr-1 ml-0.5 flex h-[18px] w-[18px] items-center justify-center rounded-full',
                'transition-all duration-150 hover:bg-surface-3 hover:text-fg-base focus-visible:opacity-100',
                dirty
                  ? 'text-accent hover:text-fg-base'
                  : 'text-fg-subtle opacity-0 group-hover/tab:opacity-100',
              )}
            >
              {dirty ? (
                <>
                  <span className="absolute inset-0 m-auto h-1.5 w-1.5 rounded-full bg-accent shadow-glow-sm transition-opacity duration-150 group-hover/tab:opacity-0" />
                  <X
                    size={10}
                    strokeWidth={2.5}
                    className="opacity-0 transition-opacity duration-150 group-hover/tab:opacity-100"
                  />
                </>
              ) : (
                <X size={10} strokeWidth={2.5} />
              )}
            </span>
          </button>
        )}
      </div>
    );
  };

  return (
    <div
      data-tauri-drag-region="false"
      onMouseDown={() => setFocusedPane(paneId)}
      className={cn(
        'flex items-center transition-colors duration-150',
        variant === 'topbar'
          ? 'h-[40px] min-w-0'
          : cn(
              'arc-tab-strip h-11 shrink-0 border-b px-2',
              isFocused
                ? 'border-border-hairline bg-bg-chrome'
                : 'border-border-hairline/60 bg-transparent',
            ),
      )}
    >
      {/* Tabs scroll; the pane controls below stay pinned to the right edge,
          so they don't slide out of reach once the strip overflows. */}
      <div
        role="tablist"
        aria-label="Tabs"
        onKeyDown={(e) => tablistKeyDown(e)}
        className="scrollbar-none flex min-w-0 flex-1 items-center gap-1 overflow-x-auto overflow-y-hidden"
      >
      {segments.map((seg) => {
        if (seg.type === 'tab') return renderPill(seg.tab);
        const tokens = groupColorTokens(seg.group.color);
        return (
          <GroupContainer
            key={seg.group.id}
            group={seg.group}
            count={seg.members.length}
            tokens={tokens}
            active={seg.members.some((m) => m.id === leaf.activeTabId) && isFocused}
            onToggle={() => toggleGroupCollapsed(seg.group.id)}
            onOpenMenu={(x, y) => setGroupMenu({ groupId: seg.group.id, x, y })}
          >
            {seg.members.map((m) => renderPill(m, tokens))}
          </GroupContainer>
        );
      })}
      </div>

      {/* Split / maximize — standard mode still allows manual splits, and this
          strip replaces `PaneHeader`, which is where those controls otherwise
          live. Without them a split would only be reachable by edge-dropping. */}
      {variant === 'leaf' && (
        <div className="flex shrink-0 items-center gap-0.5 pl-1">
          <PaneControl
            label="Split right"
            Icon={PanelRight}
            onClick={() => {
              setFocusedPane(paneId);
              if (leaf.activeTabId) void splitPane(leaf.activeTabId, 'horizontal');
            }}
          />
          <PaneControl
            label="Split down"
            Icon={PanelBottom}
            onClick={() => {
              setFocusedPane(paneId);
              if (leaf.activeTabId) void splitPane(leaf.activeTabId, 'vertical');
            }}
          />
          <PaneControl
            label={isMaximized ? 'Restore pane' : 'Maximize pane'}
            Icon={isMaximized ? Minimize2 : Maximize2}
            onClick={() => toggleMaximizePane(paneId)}
          />
        </div>
      )}

      {moveFor && (
        <WorkspaceFlyout
          anchorEl={moveFor.el}
          placement="below"
          tabId={moveFor.tabId}
          focusFirst={moveFor.kb}
          onDismiss={(refocus) => {
            if (refocus) moveFor.el.focus();
            setMoveFor(null);
          }}
        />
      )}

      {contextMenu && (
        <TabContextMenu
          tabId={contextMenu.tabId}
          x={contextMenu.x}
          y={contextMenu.y}
          closable
          inGroup={!!tabById.get(contextMenu.tabId)?.groupId}
          groupOptions={groupOptionsFor(contextMenu.tabId)}
          onClose={() => setContextMenu(null)}
          onRename={() => setRenamingTabId(contextMenu.tabId)}
          onDuplicate={() => duplicate(contextMenu.tabId)}
          onNewGroup={() => groupTabs([contextMenu.tabId])}
          onAddToGroup={(groupId) => addTabToGroup(contextMenu.tabId, groupId)}
          onRemoveFromGroup={() => removeTabFromGroup(contextMenu.tabId)}
          onCloseTab={() => {
            const tab = tabs.find((t) => t.id === contextMenu.tabId);
            if (tab) requestClose(tab.id, tab.title);
          }}
        />
      )}

      {groupMenu &&
        (() => {
          const group = tabGroups.find((g) => g.id === groupMenu.groupId);
          if (!group) return null;
          return (
            <TabGroupMenu
              x={groupMenu.x}
              y={groupMenu.y}
              group={group}
              onClose={() => setGroupMenu(null)}
            />
          );
        })()}
    </div>
  );
}

/** One trailing icon button in the strip's pane-control cluster. Matches the
 *  sizing of `PaneHeader`'s controls so the two headers feel like one family. */
function PaneControl({
  label,
  Icon,
  onClick,
}: {
  label: string;
  Icon: LucideIcon;
  onClick: () => void;
}) {
  return (
    <Tooltip label={label}>
      <button
        type="button"
        aria-label={label}
        onClick={onClick}
        className={cn(
          'flex h-[26px] w-[26px] items-center justify-center rounded-md',
          'text-fg-subtle transition-colors duration-150 hover:bg-surface-2 hover:text-fg-base',
        )}
      >
        <Icon size={14} strokeWidth={2} />
      </button>
    </Tooltip>
  );
}

/** The colour-coded shell around a group's tabs. A rail across the top paints
 *  the group's roof in its hue, so a run of tabs reads as one banded unit. The
 *  header chip toggles collapse on click and opens the group menu on double /
 *  right click; collapsing animates the member run closed (grid-fr width
 *  transition) while a count badge fades in to stand in for the hidden tabs. */
function GroupContainer({
  group,
  count,
  tokens,
  active,
  onToggle,
  onOpenMenu,
  children,
}: {
  group: TabGroup;
  count: number;
  tokens: GroupColorTokens;
  active: boolean;
  onToggle: () => void;
  onOpenMenu: (x: number, y: number) => void;
  children?: ReactNode;
}) {
  const chipRef = useRef<HTMLButtonElement>(null);
  const collapsed = group.collapsed;
  const named = !!group.name.trim();
  const openMenuAtChip = () => {
    const r = chipRef.current?.getBoundingClientRect();
    if (r) onOpenMenu(r.left, r.bottom + 4);
  };
  return (
    <div
      className={cn(
        'relative flex h-[36px] shrink-0 items-center rounded-[12px] px-1',
        'transition-shadow duration-200 ease-apple',
      )}
      style={{
        background: tokens.wrapBg,
        // Layered insets, front-to-back: the coloured roof rail always shows;
        // the full hairline ring + ambient bloom only when the group is active.
        boxShadow: [
          `inset 0 2px 0 0 ${tokens.rail}`,
          `inset 0 0 0 1px ${active ? tokens.wrapBorder : 'transparent'}`,
          active ? `0 0 16px -7px ${tokens.railGlow}` : '',
        ]
          .filter(Boolean)
          .join(', '),
      }}
    >
      <button
        ref={chipRef}
        type="button"
        onClick={onToggle}
        onDoubleClick={(e) => {
          e.preventDefault();
          openMenuAtChip();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onOpenMenu(e.clientX, e.clientY);
        }}
        title={group.name.trim() || 'Tab group'}
        aria-expanded={!collapsed}
        className={cn(
          'group/chip flex h-[26px] shrink-0 items-center gap-1.5 rounded-[8px] px-2',
          'font-display text-[12px] font-semibold tracking-tight transition-colors',
          'focus:outline-none',
        )}
        style={{ background: tokens.chipBg, color: tokens.text }}
        onMouseEnter={(e) => (e.currentTarget.style.background = tokens.chipBgHover)}
        onMouseLeave={(e) => (e.currentTarget.style.background = tokens.chipBg)}
      >
        {/* Dot ⇄ chevron: the dot is the resting glyph; on hover it yields to a
            chevron that rotates flat when expanded, hinting the toggle. */}
        <span className="relative grid h-2.5 w-2.5 shrink-0 place-items-center" aria-hidden>
          <span
            className="col-start-1 row-start-1 h-2 w-2 rounded-full transition-opacity duration-150 group-hover/chip:opacity-0"
            style={{ background: tokens.solid }}
          />
          <ChevronRight
            size={11}
            strokeWidth={2.75}
            className={cn(
              'col-start-1 row-start-1 opacity-0 transition-all duration-200 ease-apple group-hover/chip:opacity-100',
              collapsed ? 'rotate-0' : 'rotate-90',
            )}
          />
        </span>
        {named && <span className="max-w-[140px] truncate">{group.name}</span>}
        {/* Count badge — width/opacity animate so it slides in as the run
            collapses, rather than popping. */}
        <span
          aria-hidden={!collapsed}
          className={cn(
            'flex h-[15px] items-center justify-center overflow-hidden rounded-full',
            'text-[10.5px] font-bold tabular-nums transition-all duration-300 ease-apple',
            collapsed ? 'ml-0.5 min-w-[15px] px-1.5 opacity-100' : 'ml-0 w-0 px-0 opacity-0',
          )}
          style={{ background: tokens.chipBorder, color: tokens.text }}
        >
          {count}
        </span>
      </button>

      {/* Member run — the grid-fr trick collapses width smoothly. The inner
          flex carries the spacing so a collapsed group leaves no dangling gap. */}
      <div
        aria-hidden={collapsed}
        className={cn(
          'grid min-w-0 transition-[grid-template-columns,opacity] duration-300 ease-apple',
          collapsed ? 'grid-cols-[0fr] opacity-0' : 'grid-cols-[1fr] opacity-100',
        )}
      >
        <div
          className={cn(
            'flex min-w-0 items-center gap-1 overflow-hidden pl-1',
            collapsed && 'pointer-events-none',
          )}
        >
          {children}
        </div>
      </div>
    </div>
  );
}

/** Inline rename input. Autofocuses, commits on Enter / blur, cancels on
 *  Escape. Sized to match the tab pill so the strip doesn't reflow when
 *  rename mode toggles on. */
function RenameInput({
  initial,
  onCommit,
  onCancel,
}: {
  initial: string;
  onCommit: (value: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.select();
  }, []);
  return (
    <input
      ref={ref}
      aria-label="Tab name"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => onCommit(value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          onCommit(value);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          onCancel();
        }
      }}
      className={cn(
        'h-[34px] w-[180px] rounded-lg border border-accent/45 bg-bg-base px-3',
        'font-display text-[13px] font-medium tracking-tight text-fg-base',
        'focus:outline-none focus:shadow-focus',
      )}
    />
  );
}
