import { useEffect, useId, useMemo, useState } from 'react';
import {
  Ban,
  ChevronDown,
  ChevronRight,
  FileDiff,
  FolderGit2,
  Inbox,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import { cn } from '../../lib/cn';
import { reviewQueue, useWingman, type ReviewItem } from '../../state/wingman';
import type { GitChangeEntry } from '../../lib/tauri';
import { askConfirm } from '../../state/confirm';
import { EmptyState } from '../ui';

/**
 * Review queue for agent-authored changes.
 *
 * The bottleneck at 4–8 concurrent agents is review, not generation. The board
 * is organised for *dispatching* work — by card, by column; this is the
 * opposite job, so it flattens every card and run into one list of change sets
 * ordered by what needs a decision.
 *
 * Each entry is one agent's git worktree. Expanding lists the files it touched;
 * clicking a file opens ARC's own diff viewer rooted at that worktree, so the
 * diff is against the agent's base rather than the user's checkout. That's the
 * reason this lives in ARC rather than Wingman's web panel — the diff stack is
 * already here.
 */
export function WingmanReview() {
  const status = useWingman((s) => s.status);
  const cards = useWingman((s) => s.cards);
  const loading = useWingman((s) => s.boardLoading);
  const refresh = useWingman((s) => s.refreshBoard);

  const queue = useMemo(() => reviewQueue(cards), [cards]);

  useEffect(() => {
    if (status === 'connected') void refresh();
  }, [status, refresh]);

  if (status !== 'connected') {
    return (
      <EmptyState
        title="Wingman isn’t connected"
        body="Start Wingman with wingman serve, then add its address in Settings → Wingman to review its changes here."
      />
    );
  }

  const needsDecision = queue.filter((i) =>
    ['review', 'failed'].includes(i.task.status),
  ).length;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-baseline justify-between gap-2 bg-bg-chrome px-3 py-1.5">
        <div className="flex items-baseline gap-2">
          <span className="font-display text-xs font-medium tracking-tight text-fg-base">
            Wingman changes to review
          </span>
          <span role="status" className="font-display text-2xs tabular-nums text-fg-muted">
            {needsDecision > 0
              ? `${needsDecision} need a decision · ${queue.length} total`
              : `${queue.length} task${queue.length === 1 ? '' : 's'}`}
          </span>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          title="Refresh"
          aria-label="Refresh review queue"
          className="rounded p-1 text-fg-subtle transition-colors hover:bg-bg-hover hover:text-fg-base"
        >
          <RefreshCw
            size={11}
            strokeWidth={2}
            aria-hidden
            className={cn(loading && 'animate-spin motion-reduce:animate-none')}
          />
        </button>
      </div>

      {queue.length === 0 ? (
        <EmptyState
          icon={Inbox}
          title="Nothing to review"
          body="When Wingman works on a goal, each task's changes show up here for you to check."
        />
      ) : (
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {queue.map((item) => (
            <ReviewRow key={`${item.cardId}:${item.task.task_id}`} item={item} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** Colour by whether this entry is waiting on the reviewer. */
function statusTone(status: string): string {
  switch (status) {
    case 'review':
      return 'text-status-warn';
    case 'failed':
      return 'text-status-err';
    case 'done':
      return 'text-status-ok';
    case 'in_progress':
      return 'text-accent-bright';
    default:
      return 'text-fg-subtle';
  }
}

function ReviewRow({ item }: { item: ReviewItem }) {
  const [open, setOpen] = useState(false);
  const filesId = useId();
  const changes = useWingman((s) => s.worktreeChanges[item.worktree]);
  const loadChanges = useWingman((s) => s.loadWorktreeChanges);
  const openFile = useWingman((s) => s.openWorktreeFile);
  const openWorktree = useWingman((s) => s.openWorktree);
  const pilotControl = useWingman((s) => s.pilotControl);

  const { task, runId } = item;

  const toggle = () => {
    setOpen((o) => !o);
    if (!open) void loadChanges(item.worktree);
  };

  return (
    <li className="mb-px">
      <div className="flex items-start gap-1.5 px-2 py-2">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-controls={filesId}
          aria-label={open ? 'Hide changed files' : 'Show changed files'}
          className="mt-0.5 shrink-0 rounded p-0.5 text-fg-subtle hover:bg-bg-hover hover:text-fg-base"
        >
          {open ? (
            <ChevronDown size={11} strokeWidth={2.2} aria-hidden />
          ) : (
            <ChevronRight size={11} strokeWidth={2.2} aria-hidden />
          )}
        </button>

        <span
          className={cn('mt-1 shrink-0 text-2xs leading-none', statusTone(task.status))}
          title={task.status}
          aria-hidden
        >
          ●
        </span>
        <span className="sr-only">{task.status.replace(/_/g, ' ')}:</span>

        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-xs text-fg-base" title={task.title}>
            {task.title}
          </p>
          <p className="truncate font-display text-2xs text-fg-muted">
            {[
              item.cardTitle,
              task.agent_name,
              task.model,
              task.usd > 0 ? `$${task.usd.toFixed(2)}` : null,
              task.attempts > 1 ? `${task.attempts} attempts` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {/* The worker's own account of what it did. Often the fastest way to
              decide whether the diff is worth reading line by line. */}
          {task.outcome && (
            <p className="mt-0.5 line-clamp-2 font-display text-2xs leading-relaxed text-fg-muted">
              {task.outcome}
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => openWorktree(item.worktree)}
            title="Open this task's copy in Source Control"
            aria-label="Open in Source Control"
            className="rounded p-1 text-fg-subtle transition-colors hover:bg-bg-hover hover:text-fg-base"
          >
            <FolderGit2 size={11} strokeWidth={2} aria-hidden />
          </button>
          {runId && task.status === 'failed' && (
            <button
              type="button"
              onClick={() => void pilotControl(runId, 'retry', task.task_id)}
              title="Re-queue this task"
              aria-label="Retry task"
              className="rounded p-1 text-fg-subtle transition-colors hover:bg-bg-hover hover:text-fg-base"
            >
              <RotateCcw size={11} strokeWidth={2} aria-hidden />
            </button>
          )}
          {runId && !['done', 'failed'].includes(task.status) && (
            <button
              type="button"
              onClick={async () => {
                const ok = await askConfirm({
                  title: 'Stop this task?',
                  body: 'Wingman abandons it. You can re-queue it later from the board.',
                  confirmLabel: 'Stop task',
                  destructive: true,
                });
                if (ok) void pilotControl(runId, 'abort', task.task_id);
              }}
              title="Stop this task"
              aria-label="Abort task"
              className="rounded p-1 text-fg-subtle transition-colors hover:bg-bg-hover hover:text-status-err"
            >
              <Ban size={11} strokeWidth={2} aria-hidden />
            </button>
          )}
        </div>
      </div>

      {open && (
        <div id={filesId}>
          <ChangedFiles changes={changes} onOpen={(p) => openFile(item.worktree, p)} />
        </div>
      )}
    </li>
  );
}

/** Porcelain status letter → a colour. Same vocabulary Source Control uses. */
function changeTone(status: string): string {
  if (status === 'A' || status === '?') return 'text-status-ok';
  if (status === 'D') return 'text-status-err';
  if (status === 'U') return 'text-status-warn';
  return 'text-fg-muted';
}

function ChangedFiles({
  changes,
  onOpen,
}: {
  changes: GitChangeEntry[] | 'loading' | 'missing' | undefined;
  onOpen: (relPath: string) => void;
}) {
  if (changes === undefined || changes === 'loading') {
    return (
      <p role="status" className="px-8 pb-2 font-display text-2xs text-fg-muted">
        Reading changes…
      </p>
    );
  }
  if (changes === 'missing') {
    // Wingman removes worktrees when a run ends, so this is the normal state
    // for older tasks — not an error, and pointedly not "no changes".
    return (
      <p className="px-8 pb-2 font-display text-2xs text-fg-muted">
        Wingman has cleaned up this task&rsquo;s copy, so its changes are no longer on disk.
      </p>
    );
  }
  if (changes.length === 0) {
    // A real outcome: the agent ran and changed nothing.
    return (
      <p className="px-8 pb-2 font-display text-2xs text-fg-muted">
        This task didn&rsquo;t change any files.
      </p>
    );
  }
  return (
    <ul className="pb-1">
      {changes.map((c) => (
        <li key={c.path}>
          <button
            type="button"
            onClick={() => onOpen(c.path)}
            title={`Open diff for ${c.path}`}
            className="flex w-full items-center gap-1.5 px-8 py-0.5 text-left transition-colors hover:bg-bg-hover"
          >
            <FileDiff size={10} strokeWidth={2} className="shrink-0 text-fg-subtle" aria-hidden />
            <span className="min-w-0 flex-1 truncate font-mono text-2xs text-fg-muted">
              {c.path}
            </span>
            <span
              className={cn('shrink-0 font-mono text-2xs', changeTone(c.status))}
              title={c.kind}
            >
              {c.status}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
