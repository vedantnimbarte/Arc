import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, BarChart3, ChevronRight, Code, Loader2, RotateCcw } from 'lucide-react';
import { popoverPosition, type BranchPickerAnchor } from './BranchPicker';
import { Select, type SelectOption } from './Select';
import { Button, EmptyState, ErrorNote } from './ui';
import { formatTokens } from '../lib/usage';
import { useSettings } from '../state/settings';
import { isClaudeAgent, useUsage } from '../state/usage';
import { formatReset, totalCost, type PlanLimit, type UsageSummary } from '../lib/usage';
import { friendlyError } from '../lib/friendlyError';
import { isTauri, settingsWindowOpen } from '../lib/tauri';
import { cn } from '../lib/cn';
import { useFocusTrap } from '../lib/focus';

/** "1,234,567" (how lib/usage prints counts) → "1.2M"; anything else as-is. */
const compactValue = (v: string) =>
  /^\d{1,3}(,\d{3})+$/.test(v) ? formatTokens(Number(v.replace(/,/g, ''))) : v;

interface Props {
  anchor: BranchPickerAnchor;
  onClose: () => void;
}

const WIDTH = 320;

/**
 * Status bar's usage popup: pick a configured agent, run its usage command,
 * show whatever comes back. Layout follows the established popover pattern
 * (portalled material sheet) — see `BranchPicker` for the model this copies.
 */
export function UsagePopover({ anchor, onClose }: Props) {
  const agents = useSettings((s) => s.usageAgents);
  const selectedId = useUsage((s) => s.selectedId);
  const loading = useUsage((s) => s.loading);
  const results = useUsage((s) => s.results);
  const select = useUsage((s) => s.select);
  const refresh = useUsage((s) => s.refresh);
  const [showRaw, setShowRaw] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const detailsId = useId();
  useFocusTrap(panelRef);

  const agent = agents.find((a) => a.id === selectedId) ?? agents[0] ?? null;
  const result = agent ? results[agent.id] : undefined;

  // Fetch on open only when nothing is cached yet for the selected agent —
  // the refresh button is the only other trigger, per the "no polling" design.
  useEffect(() => {
    if (agent && !results[agent.id]) void refresh(agent);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent?.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const options: SelectOption<string>[] = agents.map((a) => ({ value: a.id, label: a.name }));
  const isLoading = !!agent && loading === agent.id;
  const total = totalCost(agents.map((a) => results[a.id]?.summary));
  const pos = popoverPosition(anchor, window.innerWidth, window.innerHeight);

  return createPortal(
    <div className="fixed inset-0 z-[60]" onMouseDown={onClose}>
      <div
        ref={panelRef}
        role="dialog"
        aria-label="Agent usage"
        onMouseDown={(e) => e.stopPropagation()}
        style={{ position: 'fixed', width: WIDTH, ...pos }}
        className="flex max-w-[92vw] animate-popover-in flex-col overflow-hidden rounded-md bg-bg-panel shadow-sheet"
      >
        {!agent ? (
          <EmptyState
            icon={BarChart3}
            title="Usage isn't set up yet"
            body={
              <>
                Add a command that reports your usage, like{' '}
                <span className="font-mono text-xs">ccusage</span>, in Settings → Claude Code →
                Usage commands.
              </>
            }
            className="h-auto p-6"
          >
            {isTauri && (
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  onClose();
                  void settingsWindowOpen('claude').catch(() => {});
                }}
              >
                Open Settings
              </Button>
            )}
          </EmptyState>
        ) : (
          <>
            {/* Header — agent picker + refresh */}
            <div className="flex items-center gap-2 px-3 pb-1 pt-2.5">
              <Select
                value={agent.id}
                options={options}
                onChange={select}
                ariaLabel="Usage agent"
                size="compact"
                className="flex-1"
              />
              <button
                type="button"
                onClick={() => void refresh(agent)}
                disabled={isLoading}
                aria-label="Check again"
                title="Check again"
                className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg-base disabled:cursor-not-allowed disabled:opacity-45"
              >
                <RotateCcw
                  size={12}
                  strokeWidth={2.2}
                  className={cn(isLoading && 'animate-spin')}
                />
              </button>
            </div>

            {/* Body */}
            <div className="max-h-[min(420px,60vh)] overflow-y-auto px-3.5 pb-3 pt-1">
              <p className="mb-3 font-display text-2xs leading-relaxed text-fg-muted">
                {isClaudeAgent(agent) ? (
                  'How much of your Claude plan you have used, and when each limit resets.'
                ) : (
                  <>
                    What <span className="font-mono">{agent.command}</span> reports. Change it in
                    Settings → Claude Code → Usage commands.
                  </>
                )}
              </p>

              {isClaudeAgent(agent) ? (
                <div className="space-y-3">
                  <Limits limits={result?.limits} error={result?.limitsError} loading={isLoading} />
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => setShowDetails(!showDetails)}
                      aria-expanded={showDetails}
                      aria-controls={detailsId}
                      className="flex w-full items-center gap-1 font-display text-2xs text-fg-muted transition-colors hover:text-fg-base"
                    >
                      <ChevronRight
                        size={11}
                        strokeWidth={2.2}
                        className={cn(
                          'transition-transform motion-reduce:transition-none',
                          showDetails && 'rotate-90',
                        )}
                      />
                      Tokens and cost
                      <span className="ml-auto tabular-nums text-fg-muted">
                        {result?.summary?.rows.find((r) => /cost/i.test(r.label))?.value}
                      </span>
                    </button>
                    {showDetails && (
                      <div id={detailsId} className="pt-2.5">
                        <CommandOutput
                          agentName={agent.name}
                          loading={isLoading}
                          summary={result?.summary}
                          error={result?.error}
                          showRaw={showRaw}
                          onToggleRaw={setShowRaw}
                        />
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <CommandOutput
                  agentName={agent.name}
                  loading={isLoading}
                  summary={result?.summary}
                  error={result?.error}
                  showRaw={showRaw}
                  onToggleRaw={setShowRaw}
                />
              )}
            </div>

            {/* Across agents — only worth a row once there is more than one. */}
            {agents.length > 1 && (
              <div className="flex items-center gap-2 bg-bg-chrome px-3.5 py-2 font-display text-2xs text-fg-muted">
                <span className="flex-1">
                  Total cost
                  {total.counted < agents.length &&
                    ` (${total.counted} of ${agents.length} checked)`}
                </span>
                <span className="tabular-nums text-fg-base">${total.usd.toFixed(2)}</span>
                <button
                  type="button"
                  onClick={() => agents.forEach((a) => void refresh(a))}
                  disabled={loading !== null}
                  className="rounded px-1.5 py-0.5 text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg-base disabled:opacity-45"
                >
                  Check all
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

function CommandOutput({
  agentName,
  loading,
  summary,
  error,
  showRaw,
  onToggleRaw,
}: {
  agentName: string;
  loading: boolean;
  summary: UsageSummary | null | undefined;
  error: string | null | undefined;
  showRaw: boolean;
  onToggleRaw: (v: boolean) => void;
}) {
  if (summary) return <UsageBody summary={summary} showRaw={showRaw} onToggleRaw={onToggleRaw} />;
  if (error) return <ErrorNote error={error} className="text-xs" />;
  if (!loading) return null;
  return (
    <div role="status" className="flex items-center justify-center gap-2 py-6 font-display text-xs text-fg-muted">
      <Loader2 size={13} className="animate-spin" aria-hidden />
      Checking {agentName}…
    </div>
  );
}

const SEVERITY_FILL: Record<PlanLimit['severity'], string> = {
  normal: 'bg-accent',
  warning: 'bg-status-warn',
  critical: 'bg-status-err',
};

const SEVERITY_TEXT: Record<PlanLimit['severity'], string> = {
  normal: 'text-fg-base',
  warning: 'text-status-warn',
  critical: 'text-status-err',
};

function Limits({
  limits,
  error,
  loading,
}: {
  limits: PlanLimit[] | undefined;
  error: string | undefined;
  loading: boolean;
}) {
  if (error) {
    return (
      <p className="flex items-start gap-2 font-display text-xs text-fg-muted">
        <AlertTriangle size={11} strokeWidth={2.1} className="mt-[2px] shrink-0 text-status-warn" />
        <span className="break-words" title={error}>
          Couldn&apos;t check your plan limits. {friendlyError(error).message}
        </span>
      </p>
    );
  }
  if (!limits) {
    return loading ? (
      <div className="flex items-center justify-center gap-2 py-4 font-display text-xs text-fg-muted">
        <Loader2 size={13} className="animate-spin" />
        Checking plan limits…
      </div>
    ) : null;
  }
  if (limits.length === 0) {
    return (
      <p className="font-display text-xs text-fg-muted">Your plan reported no usage limits.</p>
    );
  }
  return (
    <div className="space-y-3.5">
      {limits.map((l) => (
        <LimitMeter key={l.label} limit={l} />
      ))}
    </div>
  );
}

/**
 * One limit: how much is used, and — as a hairline tick on the track — how
 * much of the window has passed. Fill ahead of the tick means you're burning
 * faster than the window refills.
 */
function LimitMeter({ limit }: { limit: PlanLimit }) {
  // Grow from zero on open: the one bit of motion in the popover, so the
  // eye lands on the bars first.
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const { label, percent, severity, resetsAt, windowMs } = limit;
  const elapsed =
    resetsAt !== null && windowMs
      ? Math.max(0, Math.min(100, 100 - ((resetsAt - Date.now()) / windowMs) * 100))
      : null;
  const pct = Math.round(percent);

  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-display text-xs text-fg-muted">{label}</span>
        <span className={cn('font-display text-xs tabular-nums', SEVERITY_TEXT[severity])}>
          {pct}% used
        </span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        title={
          elapsed === null
            ? `${pct}% used`
            : `${pct}% used, ${Math.round(elapsed)}% of the window has passed`
        }
        className="relative mt-1.5 h-1.5 rounded-full bg-surface-3"
      >
        <div
          className={cn(
            'h-full rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none',
            SEVERITY_FILL[severity],
          )}
          style={{ width: `${shown ? percent : 0}%` }}
        />
        {elapsed !== null && (
          <div
            className="absolute -top-[3px] -bottom-[3px] w-px bg-fg-muted"
            style={{ left: `${elapsed}%` }}
          />
        )}
      </div>
      {resetsAt !== null && (
        <div className="mt-1 font-display text-2xs text-fg-muted">{formatReset(resetsAt)}</div>
      )}
    </div>
  );
}

function UsageBody({
  summary,
  showRaw,
  onToggleRaw,
}: {
  summary: UsageSummary;
  showRaw: boolean;
  onToggleRaw: (v: boolean) => void;
}) {
  // Non-JSON output has nothing to render but the raw text — no toggle needed,
  // there's only one view.
  if (!summary.json) {
    return <RawBlock text={summary.raw} />;
  }

  if (showRaw) {
    return (
      <div className="space-y-2">
        <RawToggle showRaw={showRaw} onToggle={onToggleRaw} />
        <RawBlock text={summary.raw} />
      </div>
    );
  }

  const empty = summary.rows.length === 0 && summary.groups.length === 0;

  return (
    <div className="space-y-3">
      {empty && (
        <p className="font-display text-xs text-fg-muted">
          The command ran, but it didn&apos;t report any numbers to show.
        </p>
      )}
      {summary.rows.length > 0 && <RowList rows={summary.rows} />}
      {summary.groups.map((g) => (
        <div key={g.title}>
          <div className="mb-1 font-display text-2xs font-medium text-fg-muted">{g.title}</div>
          <RowList rows={g.rows} />
        </div>
      ))}
      <RawToggle showRaw={showRaw} onToggle={onToggleRaw} />
    </div>
  );
}

function RowList({ rows }: { rows: { label: string; value: string }[] }) {
  return (
    <div className="space-y-1">
      {rows.map((r) => (
        <div key={r.label} className="flex items-baseline justify-between gap-3">
          <span className="font-display text-xs text-fg-muted">{r.label}</span>
          <span className="font-display text-xs tabular-nums text-fg-base" title={r.value}>
            {compactValue(r.value)}
          </span>
        </div>
      ))}
    </div>
  );
}

function RawToggle({ showRaw, onToggle }: { showRaw: boolean; onToggle: (v: boolean) => void }) {
  return (
    <button
      type="button"
      onClick={() => onToggle(!showRaw)}
      className="flex items-center gap-1.5 font-display text-2xs text-fg-muted transition-colors hover:text-fg-base"
    >
      <Code size={10} strokeWidth={2.2} />
      {showRaw ? 'Hide what the command printed' : 'Show what the command printed'}
    </button>
  );
}

function RawBlock({ text }: { text: string }) {
  return (
    <pre className="max-h-[280px] overflow-auto whitespace-pre-wrap break-words rounded-md bg-bg-base p-2 font-mono text-2xs text-fg-muted">
      {text.trim() || 'The command printed nothing.'}
    </pre>
  );
}
