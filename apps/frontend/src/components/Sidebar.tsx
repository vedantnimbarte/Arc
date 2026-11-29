import {
  Suspense,
  lazy,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { FileTree } from './FileTree';
import { RemoteWorkspaceBar } from './RemoteWorkspaceBar';
import { fsReveal, fsWatchStart, fsWatchStop, isTauri, settingsWindowOpen } from '../lib/tauri';
import { useFiles, type SidebarView } from '../state/files';
import { useGit } from '../state/git';
import { useGitUi } from '../state/gitUi';
import { useSsh } from '../state/ssh';
import { useSidebarLayout } from '../state/sidebarLayout';
import {
  normalizeOrder,
  PINNED_VIEW,
  resolveRailViews,
  SIDEBAR_VIEW_BY_ID,
} from '../lib/sidebarViews';
import { useDebug } from '../state/debug';
import { useDocker } from '../state/docker';
import { useProblems } from '../state/problems';
import { useTests } from '../state/tests';
import { MoreHorizontal } from 'lucide-react';
import { Tooltip } from './Tooltip';
import { formatBinding, getBinding } from '../state/shortcuts';
import { cn } from '../lib/cn';
import { useMenuFocus } from '../lib/focus';

// Every view but the file tree loads on first open, keeping them out of the
// startup bundle — Source Control alone is one of the largest modules there.
const SourceControl = lazy(() =>
  import('./SourceControl').then((m) => ({ default: m.SourceControl })),
);
const SearchView = lazy(() => import('./SearchView').then((m) => ({ default: m.SearchView })));
const OutlineView = lazy(() => import('./OutlineView').then((m) => ({ default: m.OutlineView })));
const TestExplorer = lazy(() =>
  import('./TestExplorer').then((m) => ({ default: m.TestExplorer })),
);
const ProblemsPanel = lazy(() =>
  import('./ProblemsPanel').then((m) => ({ default: m.ProblemsPanel })),
);
const DebugPanel = lazy(() => import('./DebugPanel').then((m) => ({ default: m.DebugPanel })));
const DockerPanel = lazy(() => import('./DockerPanel').then((m) => ({ default: m.DockerPanel })));
const AgentsPanel = lazy(() => import('./AgentsPanel').then((m) => ({ default: m.AgentsPanel })));
const SessionsPanel = lazy(() =>
  import('./SessionsPanel').then((m) => ({ default: m.SessionsPanel })),
);
const SshPanel = lazy(() => import('./ssh/SshPanel').then((m) => ({ default: m.SshPanel })));

/**
 * The sidebar panel body — whichever view `SidebarRail` (the vertical strip
 * on the window's right edge) has selected. The body cross-fades on switch.
 *
 * We keep the git poller here so every view shares one cache.
 */
export function Sidebar() {
  const view = useFiles((s) => s.sidebarView);
  const setSidebarView = useFiles((s) => s.setSidebarView);
  const root = useFiles((s) => s.root);
  const refresh = useGit((s) => s.refresh);
  const reset = useGit((s) => s.reset);

  // Single git refresh driver for the whole sidebar — both `SourceControl`
  // and the FileTree header badge subscribe to the same store, so the work
  // happens once. A recursive fs watcher (which also sees `.git/` churn —
  // staging, commits, checkouts) refreshes near-instantly; a slow interval
  // backstops changes the OS watcher can miss (network drives, atomic-rename
  // saves).
  useEffect(() => {
    if (!isTauri || !root) {
      reset();
      return;
    }
    let active = true;
    let unlisten: (() => void) | null = null;
    let watchId: string | null = null;
    let debounce: ReturnType<typeof setTimeout> | null = null;

    void refresh(root);

    // Coalesce a burst of fs events (git writes many `.git/*` files at once)
    // into a single refresh shortly after they settle.
    const onChange = () => {
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => void refresh(root, { background: true }), 400);
    };
    void fsWatchStart(root, onChange)
      .then((res) => {
        if (!active) {
          res.unlisten();
          void fsWatchStop(res.watchId);
          return;
        }
        watchId = res.watchId;
        unlisten = res.unlisten;
      })
      .catch(() => {
        /* Watcher unavailable; the backstop poll still keeps status fresh. */
      });

    // Skipped while the window is hidden (minimized) — nobody is looking, and
    // git status shells out. Catch up as soon as it's visible again.
    const backgroundRefresh = () => {
      if (!document.hidden) void refresh(root, { background: true });
    };
    const pollId = window.setInterval(backgroundRefresh, 20_000);
    document.addEventListener('visibilitychange', backgroundRefresh);

    return () => {
      active = false;
      if (debounce) clearTimeout(debounce);
      window.clearInterval(pollId);
      document.removeEventListener('visibilitychange', backgroundRefresh);
      unlisten?.();
      if (watchId) void fsWatchStop(watchId);
    };
  }, [refresh, reset, root]);

  // Body — cross-fades on switch. `key` re-mounts the active view so the
  // view-in animation replays each time.
  return (
    <div
      key={view}
      id={SIDEBAR_PANEL_ID}
      role="tabpanel"
      aria-labelledby={tabId(view)}
      className="flex h-full min-h-0 min-w-0 flex-col animate-view-in motion-reduce:animate-none"
    >
      {/* Which machine the tree is showing, above every view that can act on
          it. Saving to the wrong host is not a recoverable mistake, so this
          is not tucked into a menu. Renders nothing when local. */}
      <RemoteWorkspaceBar />
      <Suspense fallback={null}>
        {view === 'files' ? (
          <FileTree />
        ) : view === 'git' ? (
          <SourceControl />
        ) : view === 'search' ? (
          <SearchView />
        ) : view === 'outline' ? (
          <OutlineView />
        ) : view === 'problems' ? (
          <ProblemsPanel />
        ) : view === 'tests' ? (
          <TestExplorer />
        ) : view === 'debug' ? (
          <DebugPanel />
        ) : view === 'docker' ? (
          <DockerPanel />
        ) : view === 'agents' ? (
          <AgentsPanel />
        ) : view === 'sessions' ? (
          <SessionsPanel />
        ) : (
          <SshPanel onClose={() => setSidebarView('files')} />
        )}
      </Suspense>
    </div>
  );
}

// ── Rail helpers ────────────────────────────────────────────────────────────

const SIDEBAR_PANEL_ID = 'sidebar-view-panel';
const tabId = (view: SidebarView) => `sidebar-tab-${view}`;

/** Status dot shown on a rail item, or null when the view is quiet. */
function railBadge(
  id: SidebarView,
  gitCount: number,
  gitConflicts: number,
  sshLive: number,
): { color: string; pulse: boolean; title: string } | null {
  if (id === 'git' && gitCount > 0) {
    return gitConflicts > 0
      ? {
          color: 'bg-status-err',
          pulse: true,
          title: `${gitConflicts} conflict${gitConflicts === 1 ? '' : 's'}`,
        }
      : {
          color: 'bg-accent-bright',
          pulse: false,
          title: `${gitCount} change${gitCount === 1 ? '' : 's'}`,
        };
  }
  if (id === 'ssh' && sshLive > 0) {
    return {
      color: 'bg-status-ok',
      pulse: true,
      title: `${sshLive} live session${sshLive === 1 ? '' : 's'}`,
    };
  }
  return null;
}

// ── Activity rail ────────────────────────────────────────────────────────────

/**
 * Vertical icon strip pinned to the window's right edge — the mirror of the
 * workspace rail on the left. Clicking an icon reveals that view in the panel
 * to its left; the rail stays put when the panel collapses (⌘B), so there is
 * always a way back. Icon-only by design: the active view is marked by a
 * ribbon and named in its tooltip.
 */
export function SidebarRail() {
  const view = useFiles((s) => s.sidebarView);
  const show = useFiles((s) => s.showSidebarView);
  const setSidebarView = useFiles((s) => s.setSidebarView);
  const collapsed = useFiles((s) => s.collapsed);
  const toggleCollapsed = useFiles((s) => s.toggleCollapsed);
  const gitCount = useGit((s) => s.entries.length);
  const gitConflicts = useGit((s) =>
    s.entries.reduce((n, e) => (e.kind === 'conflict' ? n + 1 : n), 0),
  );
  const sshLive = useSsh((s) => Object.keys(s.liveByHost).length);
  const labels = useFiles((s) => s.railLabels);
  const order = useSidebarLayout((s) => s.order);
  const hidden = useSidebarLayout((s) => s.hidden);
  const relevant = useRelevantViews();
  // A hidden view still shows while it's open or while the project needs it,
  // so shortcuts and the More menu always land on a visible rail item.
  const views = useMemo(
    () =>
      resolveRailViews(
        order,
        hidden.filter((id) => id !== view && !relevant.includes(id)),
      ),
    [order, hidden, view, relevant],
  );
  const moreViews = useMemo(
    () =>
      normalizeOrder(order)
        .filter((id) => !views.some((v) => v.id === id))
        .map((id) => SIDEBAR_VIEW_BY_ID[id]),
    [order, views],
  );
  const menu = useRailMenu();
  const btnRefs = useRef(new Map<SidebarView, HTMLButtonElement | null>());

  // If the active view gets hidden (via Settings / context menu), fall back to
  // the Explorer so the rail always has a highlighted, reachable item. Uses
  // `setSidebarView`, not `show`, so a hidden view can't force a collapsed
  // panel back open.
  useEffect(() => {
    if (!views.some((v) => v.id === view)) setSidebarView(PINNED_VIEW);
  }, [views, view, setSidebarView]);

  // Arrow-key navigation with automatic activation — the standard ARIA tabs
  // pattern. Up/Down (and Left/Right) wrap; Home/End jump to the ends.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const len = views.length;
    if (len === 0) return;
    const idx = views.findIndex((v) => v.id === view);
    let next = idx < 0 ? 0 : idx;
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowRight':
        next = (next + 1) % len;
        break;
      case 'ArrowUp':
      case 'ArrowLeft':
        next = (next - 1 + len) % len;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = len - 1;
        break;
      default:
        return;
    }
    const nextView = views[next];
    if (!nextView) return;
    e.preventDefault();
    show(nextView.id);
    btnRefs.current.get(nextView.id)?.focus();
  };

  return (
    <div
      role="tablist"
      aria-orientation="vertical"
      aria-label="Sidebar views"
      onKeyDown={onKeyDown}
      className={cn(
        'flex h-full w-full flex-col gap-1 pb-2 pt-1',
        labels ? 'items-stretch px-1.5' : 'items-center',
      )}
    >
      {views.map(({ id, label, Icon, shortcut }) => {
        // `selected` drives the roving tabindex / ARIA (so the rail stays
        // reachable while collapsed); `active` is the visual highlight, only
        // shown while the panel is actually open — VS Code style.
        const selected = view === id;
        const active = selected && !collapsed;
        const badge = railBadge(id, gitCount, gitConflicts, sshLive);
        const binding = shortcut ? getBinding(shortcut) : null;
        const kbd = binding ? formatBinding(binding) : undefined;
        const button = (
          <button
            key={id}
            ref={(el) => btnRefs.current.set(id, el)}
            type="button"
            role="tab"
            id={tabId(id)}
            aria-selected={selected}
            aria-expanded={active}
            aria-controls={SIDEBAR_PANEL_ID}
            aria-label={label}
            aria-describedby={badge ? `${tabId(id)}-badge` : undefined}
            tabIndex={selected ? 0 : -1}
            title={[label, kbd, badge?.title].filter(Boolean).join(' · ')}
            // Clicking the open view closes the panel; anything else opens it on that view.
            onClick={() => (active ? toggleCollapsed() : show(id))}
            onContextMenu={(e) => menu.open(id, e)}
            className={cn(
              'group relative flex h-9 items-center rounded-lg outline-none',
              labels ? 'w-full justify-start gap-2.5 px-2.5' : 'w-9 justify-center',
              'transition-all duration-200 ease-out-soft active:scale-95 motion-reduce:transition-none',
              'focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent/85',
              active
                ? 'bg-bg-panel text-fg-base'
                : 'text-fg-muted hover:bg-bg-base hover:text-fg-base',
            )}
          >
            {/* Ribbon marks the active view — on the outer (left) edge, the
                vertical analogue of a top rail's underline. */}
            {active && (
              <span
                aria-hidden
                className={cn(
                  'pointer-events-none absolute top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-r-full bg-accent',
                  labels ? '-left-1' : '-left-2',
                )}
              />
            )}
            {/* The badge hangs off the icon, not the button, so it stays put
                when the label widens the row. */}
            <span className="relative flex shrink-0 items-center justify-center">
              <Icon size={17} strokeWidth={1.8} />
              {badge && <span id={`${tabId(id)}-badge`} className="sr-only">{badge.title}</span>}
              {badge && (
                <span
                  aria-hidden
                  title={badge.title}
                  className={cn(
                    'pointer-events-none absolute -right-1 -top-1 h-[5px] w-[5px] rounded-full ring-1 ring-bg-chrome',
                    badge.color,
                    badge.pulse && 'animate-pulse-soft motion-reduce:animate-none',
                  )}
                />
              )}
            </span>
            {labels && (
              <span className="min-w-0 flex-1 truncate text-left font-display text-sm">
                {label}
              </span>
            )}
          </button>
        );
        // With labels off the icon is the only cue, so it gets a real tooltip
        // rather than the ~1s native one. Opens right — the rail hugs the
        // window's left edge.
        return labels ? (
          button
        ) : (
          <Tooltip key={id} label={label} kbd={kbd} side="right">
            {button}
          </Tooltip>
        );
      })}
      {moreViews.length > 0 && (
        <Tooltip label="More views" side="right">
          <button
            type="button"
            aria-label="More views"
            aria-haspopup="menu"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              menu.openItems(
                moreViews.map(({ id, label }) => ({ label, onClick: () => show(id) })),
                r.right + 6,
                r.top,
              );
            }}
            className={cn(
              'flex h-9 items-center rounded-lg text-fg-muted outline-none transition-colors hover:bg-bg-base hover:text-fg-base',
              'focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent/85',
              labels ? 'w-full justify-start gap-2.5 px-2.5' : 'w-9 justify-center',
            )}
          >
            <MoreHorizontal size={17} strokeWidth={1.8} className="shrink-0" />
            {labels && <span className="font-display text-sm">More</span>}
          </button>
        </Tooltip>
      )}
      {menu.node}
    </div>
  );
}

/** Hidden views that should be on the rail right now because the project is
 *  using them. Only signals that are cheap or already loaded: no scans start
 *  here except the compose-file check, which is one directory read. */
function useRelevantViews(): SidebarView[] {
  const root = useFiles((s) => s.root);
  const debugging = useDebug((s) => s.status !== 'idle');
  const usesSsh = useSsh((s) => s.hosts.length > 0 || Object.keys(s.liveByHost).length > 0);
  const hasTests = useTests((s) => s.hasTestRunner || s.frameworks.length > 0);
  const hasProblems = useProblems((s) =>
    Object.values(s.results).some((r) => r.problems.length > 0),
  );
  const usesDocker = useDocker((s) => s.composeFile !== null || s.containers.length > 0);
  useEffect(() => {
    void useDocker.getState().detectCompose(root);
    // Manifests only: shows Tests when a runner is configured. Never runs it.
    void useTests.getState().detect(root);
  }, [root]);
  return useMemo(() => {
    const out: SidebarView[] = [];
    if (debugging) out.push('debug');
    if (usesSsh) out.push('ssh');
    if (hasTests) out.push('tests');
    if (hasProblems) out.push('problems');
    if (usesDocker) out.push('docker');
    return out;
  }, [debugging, usesSsh, hasTests, hasProblems, usesDocker]);
}

// ── Rail context menu ────────────────────────────────────────────────────────

type RailMenuItem = { separator: true } | { separator?: false; label: string; onClick: () => void };

const revealLabel = () =>
  typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform)
    ? 'Reveal in Finder'
    : 'Reveal in Explorer';

/** Per-view quick actions — the contextual top of the menu. */
function railQuickActions(view: SidebarView): RailMenuItem[] {
  switch (view) {
    case 'files': {
      const collapsed = useFiles.getState().collapsed;
      return [
        {
          label: revealLabel(),
          onClick: () => {
            const root = useFiles.getState().root;
            if (root && isTauri) void fsReveal(root);
          },
        },
        {
          label: collapsed ? 'Expand sidebar' : 'Collapse sidebar',
          onClick: () => useFiles.getState().toggleCollapsed(),
        },
      ];
    }
    case 'git':
      return [
        {
          label: 'Pull requests',
          onClick: () => {
            useFiles.getState().showSidebarView('git');
            useGitUi.getState().openPrList();
          },
        },
        {
          label: 'Worktrees',
          onClick: () => {
            useFiles.getState().showSidebarView('git');
            useGitUi.getState().setWorktreePanelOpen(true);
          },
        },
        {
          label: 'Rebase',
          onClick: () => {
            useFiles.getState().showSidebarView('git');
            useGitUi.getState().setRebasePanelOpen(true);
          },
        },
        {
          label: 'Undo history (reflog)',
          onClick: () => {
            useFiles.getState().showSidebarView('git');
            useGitUi.getState().setReflogPanelOpen(true);
          },
        },
        {
          label: 'Find the commit that broke it',
          onClick: () => {
            useFiles.getState().showSidebarView('git');
            useGitUi.getState().setBisectPanelOpen(true);
          },
        },
      ];
    case 'ssh':
      return [
        {
          label: 'Manage hosts',
          onClick: () => {
            useFiles.getState().showSidebarView('ssh');
            useSsh.getState().setPanelTab('hosts');
          },
        },
        {
          label: 'Manage keys',
          onClick: () => {
            useFiles.getState().showSidebarView('ssh');
            useSsh.getState().setPanelTab('keys');
          },
        },
      ];
    default:
      return [];
  }
}

/** Full menu = per-view quick actions + shared customization (reorder / hide /
 *  customize). Handlers read stores lazily so the menu doesn't subscribe. */
function railMenuItems(view: SidebarView): RailMenuItem[] {
  const quick = railQuickActions(view);
  const items: RailMenuItem[] = [...quick];
  if (quick.length) items.push({ separator: true });
  items.push({
    label: 'Move up',
    onClick: () => useSidebarLayout.getState().move(view, -1),
  });
  items.push({
    label: 'Move down',
    onClick: () => useSidebarLayout.getState().move(view, 1),
  });
  if (view !== PINNED_VIEW) {
    items.push({
      label: `Hide ${SIDEBAR_VIEW_BY_ID[view].label}`,
      onClick: () => useSidebarLayout.getState().setHidden(view, true),
    });
  }
  items.push({
    label: useFiles.getState().railLabels ? 'Hide View Names' : 'Show View Names',
    onClick: () => useFiles.getState().toggleRailLabels(),
  });
  items.push({
    label: 'Customize sidebar…',
    onClick: () => {
      if (isTauri) void settingsWindowOpen('sidebar').catch(() => {});
    },
  });
  return items;
}

/** Shared right-click menu wiring for both rails. `open(view, event)` parks a
 *  menu at the cursor; `node` renders it (a portal, so placement is moot). */
function useRailMenu() {
  const [menu, setMenu] = useState<{ x: number; y: number; items: RailMenuItem[] } | null>(null);
  const open = (view: SidebarView, e: ReactMouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, items: railMenuItems(view) });
  };
  const openItems = (items: RailMenuItem[], x: number, y: number) => setMenu({ x, y, items });
  const node = menu ? <RailContextMenu {...menu} onClose={() => setMenu(null)} /> : null;
  return { open, openItems, node };
}

function RailContextMenu({
  x,
  y,
  items,
  onClose,
}: {
  x: number;
  y: number;
  items: RailMenuItem[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const menu = useMenuFocus(ref);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setPos({
      x: x + width > window.innerWidth ? Math.max(0, window.innerWidth - width - 8) : x,
      y: y + height > window.innerHeight ? Math.max(0, window.innerHeight - height - 8) : y,
    });
  }, [x, y]);

  useEffect(() => {
    const onMouse = (e: globalThis.MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onMouse, { capture: true });
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onMouse, { capture: true });
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={ref}
      style={{ left: pos.x, top: pos.y }}
      role="menu"
      aria-label="View actions"
      {...menu}
      className="fixed z-[9999] min-w-[172px] rounded-xl border border-edge-2 bg-bg-panel p-1.5 shadow-2xl shadow-black/70 animate-view-in motion-reduce:animate-none"
    >
      {items.map((item, i) =>
        item.separator ? (
          <div key={`sep-${i}`} role="separator" className="my-1 border-t border-edge-2" />
        ) : (
          <button
            key={item.label}
            type="button"
            role="menuitem"
            onClick={() => {
              item.onClick();
              onClose();
            }}
            className="flex w-full items-center rounded-md px-3 py-[5px] font-display text-sm tracking-tight text-fg-base/90 transition-colors duration-100 hover:bg-surface-2 hover:text-fg-base focus-visible:bg-surface-2"
          >
            {item.label}
          </button>
        ),
      )}
    </div>,
    document.body,
  );
}
