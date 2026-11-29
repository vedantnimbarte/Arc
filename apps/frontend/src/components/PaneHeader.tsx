import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  FileCode,
  GitBranch,
  GitCompare,
  Github,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Monitor,
  PanelBottom,
  PanelRight,
  Send,
  Server,
  Sparkles,
  BarChart3,
  BookOpen,
  Terminal as TerminalIcon,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { BranchPickerAnchor } from './BranchPicker';
import { findLeaf, layoutModeOf, useWorkspace, type Tab } from '../state/workspace';
import { gitStatus, isTauri } from '../lib/tauri';
import { useFiles } from '../state/files';
import { useGit } from '../state/git';
import { Tooltip } from './Tooltip';
import { AgentQueueButton } from './AgentQueue';
import { MoveIcon, WorkspaceFlyout } from './MoveToWorkspace';
import { cn } from '../lib/cn';
import { useMenuFocus } from '../lib/focus';

const BranchPicker = lazy(() =>
  import('./BranchPicker').then((m) => ({ default: m.BranchPicker })),
);

// Below this header width, the split/maximize buttons collapse into a "⋯"
// overflow menu so they never overlap the title.
const COMPACT_BELOW = 300;

interface OverflowAction {
  key: string;
  label: string;
  Icon: LucideIcon;
  run: () => void;
}

interface Props {
  paneId: string;
}

export function iconForKind(kind: Tab['kind']): LucideIcon {
  switch (kind) {
    case 'terminal':
      return TerminalIcon;
    case 'preview':
      return Monitor;
    case 'apiclient':
      return Send;
    case 'ssh':
      return Server;
    case 'diff':
    case 'agent-runs':
      return GitCompare;
    case 'github':
      return Github;
    case 'claude':
      return Sparkles;
    case 'usage':
      return BarChart3;
    case 'memory':
      return BookOpen;
    default:
      return FileCode;
  }
}

/**
 * Single-terminal pane header (tiling model — one terminal per pane). Shows a
 * running/idle status dot, a `name · folder` title, the cwd's git branch, and
 * split / maximize / close controls. Replaces the old multi-tab strip.
 */
export function PaneHeader({ paneId }: Props) {
  const leaf = useWorkspace((s) => findLeaf(s.layout, paneId));
  const tabs = useWorkspace((s) => s.tabs);
  const focusedPaneId = useWorkspace((s) => s.focusedPaneId);
  const maximizedPaneId = useWorkspace((s) => s.maximizedPaneId);
  const running = useWorkspace((s) => (leaf?.activeTabId ? !!s.tabRunning[leaf.activeTabId] : false));
  const setFocusedPane = useWorkspace((s) => s.setFocusedPane);
  const setActive = useWorkspace((s) => s.setActive);
  const closeTab = useWorkspace((s) => s.closeTab);
  const splitPane = useWorkspace((s) => s.splitPane);
  const toggleMaximizePane = useWorkspace((s) => s.toggleMaximizePane);
  // Floating's main window is already maximized and never splits.
  const floating = useWorkspace((s) => layoutModeOf(s.workspaces, s.activeWorkspaceId) === 'floating');

  const tab = leaf?.activeTabId ? tabs.find((t) => t.id === leaf.activeTabId) ?? null : null;
  const cwd = tab?.kind === 'terminal' ? tab.cwd : undefined;
  // Bumped after a checkout so the cached branch for this cwd is re-read.
  const [branchNonce, setBranchNonce] = useState(0);
  const branch = useBranch(cwd, branchNonce);

  const rootRef = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<{ x: number; y: number } | null>(null);
  const [branchAnchor, setBranchAnchor] = useState<BranchPickerAnchor | null>(null);
  const [moveAnchor, setMoveAnchor] = useState<{ el: HTMLElement; kb: boolean } | null>(null);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const obs = new ResizeObserver(() => {
      const wide = el.getBoundingClientRect().width >= COMPACT_BELOW;
      setCompact(!wide);
      if (wide) setMenuAnchor(null); // close the popover once controls fit again
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  if (!leaf || !tab) return null;

  const isFocused = paneId === focusedPaneId;
  const isMaximized = maximizedPaneId === paneId;
  const folder = tab.cwd ? basename(tab.cwd) : null;
  const Icon = iconForKind(tab.kind);

  const overflow: OverflowAction[] = floating ? [] : [
    {
      key: 'split-right',
      label: 'Split right',
      Icon: PanelRight,
      run: () => {
        setFocusedPane(paneId);
        void splitPane(tab.id, 'horizontal');
      },
    },
    {
      key: 'split-down',
      label: 'Split down',
      Icon: PanelBottom,
      run: () => {
        setFocusedPane(paneId);
        void splitPane(tab.id, 'vertical');
      },
    },
    {
      key: 'maximize',
      label: isMaximized ? 'Restore pane' : 'Maximize pane',
      Icon: isMaximized ? Minimize2 : Maximize2,
      run: () => toggleMaximizePane(paneId),
    },
  ];

  return (
    <div
      ref={rootRef}
      data-tauri-drag-region="false"
      onMouseDown={() => {
        setFocusedPane(paneId);
        setActive(tab.id);
      }}
      className="flex h-10 shrink-0 items-center gap-2 px-3"
    >
      {/* Running/idle status dot, with its state spoken politely for the
          focused pane only — every pane announcing would be noise. */}
      <span role="status" className="sr-only">
        {isFocused && running ? 'Running' : ''}
      </span>
      <span
        aria-hidden
        title={running ? 'Running' : 'Idle'}
        className={cn(
          'h-[7px] w-[7px] shrink-0 rounded-full transition-colors duration-200',
          running
            ? 'animate-pulse-soft bg-status-ok shadow-[0_0_6px_theme(colors.status.ok)]'
            : isFocused
              ? 'bg-fg-muted'
              : 'bg-fg-subtle',
        )}
      />

      <Icon
        size={14}
        strokeWidth={2}
        className={cn('shrink-0', isFocused ? 'text-accent-bright' : 'text-fg-subtle')}
      />

      {/* name · folder */}
      <div className="flex min-w-0 items-baseline gap-1.5">
        <span className="truncate font-display text-sm font-medium tracking-tight text-fg-base/90">
          {tab.title}
        </span>
        {folder && (
          <span className="shrink-0 truncate font-display text-xs text-fg-subtle">
            · {folder}
          </span>
        )}
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-1 pl-1">
        {/* Pane actions stay out of sight until you reach for the pane (hover
            or keyboard focus), or while one of their popovers is open. Close
            is always shown. */}
        <div
          className={cn(
            'flex items-center gap-1 transition-opacity duration-150 motion-reduce:transition-none',
            menuAnchor || moveAnchor || branchAnchor
              ? 'opacity-100'
              : 'opacity-0 group-focus-within/pane:opacity-100 group-hover/pane:opacity-100',
          )}
        >
        {/* Branch pill only when there's room — it's the first thing to yield. */}
        {branch && !compact && (
          <button
            type="button"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setBranchAnchor({ x: r.left, y: r.bottom, placement: 'below' });
            }}
            className="flex items-center gap-1 rounded-full bg-surface-2 px-1.5 py-0.5 font-mono text-2xs text-fg-muted transition-colors hover:bg-surface-3 hover:text-fg-base"
            title={`On branch ${branch} — switch branch`}
          >
            <GitBranch size={9} strokeWidth={2.2} className="shrink-0" />
            <span className="max-w-[96px] truncate">{branch}</span>
          </button>
        )}

        {/* Wide: split-right, split-down, maximize inline. Narrow: collapse them
            into a "⋯" overflow popover so they never overlap the title. */}
        {overflow.length === 0 ? null : compact ? (
          <button
            type="button"
            aria-label="More actions"
            title="Split, maximize and close this pane"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              const r = e.currentTarget.getBoundingClientRect();
              setMenuAnchor((m) => (m ? null : { x: r.right, y: r.bottom + 4 }));
            }}
            className={cn(
              'flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-surface-3 hover:text-fg-base',
              menuAnchor ? 'bg-surface-3 text-fg-base' : 'text-fg-subtle',
            )}
          >
            <MoreHorizontal size={14} strokeWidth={2} />
          </button>
        ) : (
          overflow.map((a) => (
            <HeaderButton key={a.key} label={a.label} onClick={a.run}>
              <a.Icon size={13} strokeWidth={2} />
            </HeaderButton>
          ))
        )}

        <AgentQueueButton tab={tab} size={12} className="h-[22px] rounded" />

        <HeaderButton
          label="Move to workspace"
          active={!!moveAnchor}
          onClick={(e) => {
            // `detail` is 0 for a keyboard-activated click.
            const next = { el: e.currentTarget, kb: e.detail === 0 };
            setMoveAnchor((a) => (a ? null : next));
          }}
        >
          <MoveIcon size={13} strokeWidth={2} />
        </HeaderButton>
        </div>

        {/* Always offered, last tab included — emptying the workspace shows
            the launcher rather than nothing. */}
        <HeaderButton label="Close pane" onClick={() => closeTab(tab.id)}>
          <X size={13} strokeWidth={2.2} />
        </HeaderButton>
      </div>

      {menuAnchor && (
        <OverflowMenu
          x={menuAnchor.x}
          y={menuAnchor.y}
          branch={branch}
          actions={overflow}
          onClose={() => setMenuAnchor(null)}
        />
      )}

      {moveAnchor && (
        <WorkspaceFlyout
          anchorEl={moveAnchor.el}
          placement="below"
          tabId={tab.id}
          focusFirst={moveAnchor.kb}
          onDismiss={(refocus) => {
            if (refocus) moveAnchor.el.focus();
            setMoveAnchor(null);
          }}
        />
      )}

      {branchAnchor && (
        <Suspense fallback={null}>
          <BranchPicker
            anchor={branchAnchor}
            root={cwd}
            onClose={() => setBranchAnchor(null)}
            onCheckedOut={() => {
              if (cwd) branchCache.delete(cwd);
              setBranchNonce((n) => n + 1);
              const wsRoot = useFiles.getState().root;
              if (wsRoot) void useGit.getState().refresh(wsRoot);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

/** Popover of the collapsed header actions. Portaled to the body so it escapes
 *  the pane's `overflow-hidden`, right-aligned to the "⋯" button. */
function OverflowMenu({
  x,
  y,
  branch,
  actions,
  onClose,
}: {
  x: number;
  y: number;
  branch: string | null;
  actions: OverflowAction[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const menu = useMenuFocus(ref);
  useEffect(() => {
    const onDown = () => onClose();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    const t = setTimeout(() => {
      window.addEventListener('mousedown', onDown);
      window.addEventListener('keydown', onKey);
    }, 0);
    return () => {
      clearTimeout(t);
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const WIDTH = 184;
  const left = Math.max(8, x - WIDTH);
  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label="More pane actions"
      {...menu}
      style={{ position: 'fixed', top: y, left, width: WIDTH }}
      className="material-sheet z-[60] animate-popover-in overflow-hidden rounded-md py-1 shadow-sheet ring-1 ring-edge-2"
      onMouseDown={(e) => e.stopPropagation()}
    >
      {branch && (
        <div className="flex items-center gap-1.5 px-3 pb-1 pt-0.5 font-mono text-2xs text-fg-muted">
          <GitBranch size={9} strokeWidth={2.2} className="shrink-0" />
          <span className="truncate">{branch}</span>
        </div>
      )}
      {actions.map((a) => (
        <button
          key={a.key}
          role="menuitem"
          onClick={() => {
            a.run();
            onClose();
          }}
          className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left font-display text-sm text-fg-base/90 transition-colors hover:bg-surface-2 focus-visible:bg-surface-2"
        >
          <a.Icon size={13} strokeWidth={2} className="shrink-0 text-fg-subtle" />
          <span className="flex-1 truncate">{a.label}</span>
        </button>
      ))}
    </div>,
    document.body,
  );
}

function HeaderButton({
  label,
  onClick,
  active,
  children,
}: {
  label: string;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  /** Its popover is open. */
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Tooltip label={label} side="bottom">
      <button
        type="button"
        aria-label={label}
        aria-expanded={active}
        onClick={(e) => {
          e.stopPropagation();
          onClick(e);
        }}
        className={cn(
          'flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-surface-3 hover:text-fg-base',
          active ? 'bg-surface-3 text-fg-base' : 'text-fg-subtle',
        )}
      >
        {children}
      </button>
    </Tooltip>
  );
}

/** Last path segment, forward or back slashes. */
function basename(p: string): string {
  const parts = p.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? p;
}

// cwd → branch, cached so panes sharing a repo don't each re-query.
const branchCache = new Map<string, string | null>();

function useBranch(cwd: string | undefined, nonce = 0): string | null {
  const [branch, setBranch] = useState<string | null>(cwd ? branchCache.get(cwd) ?? null : null);
  useEffect(() => {
    if (!isTauri || !cwd) {
      setBranch(null);
      return;
    }
    const cached = branchCache.get(cwd);
    if (cached !== undefined) setBranch(cached);
    let cancelled = false;
    void gitStatus(cwd)
      .then((info) => {
        if (cancelled) return;
        const b = info?.branch ?? null;
        branchCache.set(cwd, b);
        setBranch(b);
      })
      .catch(() => {
        if (!cancelled) setBranch(null);
      });
    return () => {
      cancelled = true;
    };
  }, [cwd, nonce]);
  return branch;
}
