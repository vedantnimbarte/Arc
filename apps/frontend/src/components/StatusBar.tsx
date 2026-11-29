import { Suspense, lazy, useState } from 'react';
import {
  BellRing,
  CircleDollarSign,
  Radio,
  Gauge,
  FolderOpen,
  GitBranch,
  type LucideIcon,
} from 'lucide-react';
import type { BranchPickerAnchor } from './BranchPicker';
import { useFiles } from '../state/files';
import { useSettings } from '../state/settings';
import { useWorkspace } from '../state/workspace';
import { useUsage } from '../state/usage';
import type { PlanLimit } from '../lib/usage';
import { runCommand } from '../state/commands';
import { useChatSessions } from '../state/agentSessions';
import { useGit } from '../state/git';
import { cn } from '../lib/cn';

const UsagePopover = lazy(() =>
  import('./UsagePopover').then((m) => ({ default: m.UsagePopover })),
);

/**
 * Thin strip along the bottom of the window: which folder you're in, what
 * branch you're on, and what wants your attention.
 *
 * Arc used to carry a much heavier status bar (breadcrumbs, shell picker,
 * branch switcher — see commit a9e77ed) and it was removed for good reason.
 * This is deliberately not that: it is the app's only always-visible surface
 * that answers "where am I", and every item is a shortcut to the sidebar view
 * that owns it, so it teaches the layout rather than duplicating it.
 */
export function StatusBar() {
  const root = useFiles((s) => s.root);
  const showSidebarView = useFiles((s) => s.showSidebarView);
  const branch = useGit((s) => s.info?.branch ?? null);
  const changed = useGit((s) => s.entries.length);
  const broadcastInput = useWorkspace((s) => s.broadcastInput);
  // Chat agents count only while blocked on a permission; a finished chat
  // turn is the user's to pick up when they like.
  const chatWaiting = useChatSessions((s) =>
    Object.values(s.snaps)
      .filter((c) => c.pending)
      .map((c) => c.agent)
      .join(', '),
  );
  const chatWaitingCount = useChatSessions(
    (s) => Object.values(s.snaps).filter((c) => c.pending).length,
  );
  const waitingCount = useWorkspace((s) => Object.keys(s.agentWaiting).length) + chatWaitingCount;
  const tabsWaiting = useWorkspace((s) =>
    Object.keys(s.agentWaiting)
      .map((id) => s.tabs.find((t) => t.id === id)?.title)
      .filter(Boolean)
      .join(', '),
  );
  const waitingTitle = [tabsWaiting, chatWaiting].filter(Boolean).join(', ');
  const usageAgents = useSettings((s) => s.usageAgents);
  const usageSelectedId = useUsage((s) => s.selectedId);
  const usageResults = useUsage((s) => s.results);
  const [usageAnchor, setUsageAnchor] = useState<BranchPickerAnchor | null>(null);
  const usageAgent = usageAgents.find((a) => a.id === usageSelectedId) ?? usageAgents[0] ?? null;
  const usageResult = usageAgent ? usageResults[usageAgent.id] : undefined;
  const usageCost = usageResult?.summary?.rows.find((r) => /cost/i.test(r.label))?.value;
  // The limit closest to full is the one that will stop you first.
  const topLimit = usageResult?.limits?.reduce<PlanLimit | undefined>(
    (top, l) => (!top || l.percent > top.percent ? l : top),
    undefined,
  );

  return (
    <footer className="material-toolbar flex h-7 shrink-0 items-center gap-1 px-2.5 font-display text-xs text-fg-muted">
      {/* Folder — the answer to "what am I even looking at". With no root
          picked yet this is the call to action instead. */}
      <Item
        icon={FolderOpen}
        onClick={() => (root ? showSidebarView('files') : void runCommand('workspace.open-folder'))}
        label={root ? basename(root) : 'Open a folder…'}
        title={root ?? 'Choose the folder to work in'}
        accent={!root}
      />
      {branch && (
        <Item
          icon={GitBranch}
          onClick={() => showSidebarView('git')}
          label={branch}
          title="Show changes"
        >
          {changed > 0 && <span className="shrink-0 text-fg-muted">{changed} changed</span>}
        </Item>
      )}

      <div className="flex-1" />

      {/* Agents that stopped and want you. Clicking walks to the one that has
          waited longest; typing into it clears it. */}
      {waitingCount > 0 && (
        <Item
          icon={BellRing}
          onClick={() => void runCommand('shortcut.next-waiting-agent')}
          label={`${waitingCount} waiting`}
          title={`Waiting on you: ${waitingTitle}`}
          accent
        />
      )}

      {/* Loud on purpose: typing into every terminal at once is exactly the
          mode you must not forget you're in. */}
      {broadcastInput && (
        <Item
          icon={Radio}
          onClick={() => useWorkspace.getState().toggleBroadcastInput()}
          label="Broadcasting"
          title="Keystrokes go to every terminal in this workspace — click to stop"
          danger
        />
      )}

      {usageAgents.length > 0 && (
        <Item
          icon={topLimit ? Gauge : CircleDollarSign}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setUsageAnchor({ x: r.left, y: r.top, placement: 'above' });
          }}
          label={topLimit ? `${Math.round(topLimit.percent)}%` : (usageCost ?? 'Usage')}
          title={topLimit ? `${topLimit.label}: ${Math.round(topLimit.percent)}% used` : 'Agent token & credit usage'}
          warn={topLimit?.severity === 'warning'}
          danger={topLimit?.severity === 'critical'}
        />
      )}

      {/* Always mounted so a change is announced: a live region that appears
          with its first message often isn't. */}
      <div role="status" className="sr-only">
        {[
          waitingCount > 0 && `${waitingCount} agent${waitingCount === 1 ? '' : 's'} waiting on you`,
          broadcastInput && 'Broadcasting keystrokes to every terminal',
        ]
          .filter(Boolean)
          .join('. ')}
      </div>

      <Suspense fallback={null}>
        {usageAnchor && <UsagePopover anchor={usageAnchor} onClose={() => setUsageAnchor(null)} />}
      </Suspense>
    </footer>
  );
}

/** Last path segment of a path, forward or back slashes. */
function basename(p: string): string {
  const parts = p.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? p;
}

function Item({
  icon: Icon,
  label,
  title,
  onClick,
  accent,
  danger,
  warn,
  children,
}: {
  icon: LucideIcon;
  label: string;
  title: string;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  /** Draw attention — used for the "no folder yet" call to action. */
  accent?: boolean;
  /** Tint the whole pill for something that needs attention now — e.g. an
   *  unresolved merge conflict. No extra width, unlike a text badge. */
  danger?: boolean;
  /** Softer than `danger` — something approaching a limit. */
  warn?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={cn(
        'flex h-[22px] max-w-[260px] items-center gap-1.5 rounded-md px-2 transition-colors',
        'hover:bg-surface-2 hover:text-fg-base',
        'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/85',
        danger ? 'text-status-err' : warn ? 'text-status-warn' : accent && 'text-accent-bright',
      )}
    >
      <Icon size={12} strokeWidth={2} className="shrink-0" />
      {/* min-w-0: a flex child's default min-width is its content's intrinsic
          width, which defeats `truncate` entirely — this is what let a long
          branch name shove the sibling badge into wrapping instead of
          ellipsizing. */}
      <span className="min-w-0 truncate">{label}</span>
      {children}
    </button>
  );
}
