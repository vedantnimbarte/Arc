import { useEffect, useMemo } from 'react';
import { BarChart3, RefreshCw } from 'lucide-react';
import { summarize, useUsageLog } from '../state/usageLog';
import { formatTokens } from '../lib/usage';
import { Button, EmptyState, ErrorNote } from './ui';
import { cn } from '../lib/cn';

const WINDOW_DAYS = 30;


const formatCost = (cost: number | null) => (cost === null ? '—' : `$${cost.toFixed(2)}`);

/** "Nov 3" for the chart's axis. `day` is the log's YYYY-MM-DD key. */
const shortDate = (day: string) =>
  new Date(`${day}T00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/**
 * Agent usage at a glance: totals, a 30-day activity strip, spend by model and
 * the heaviest sessions. Cost comes only from turns Arc recorded itself;
 * imported Claude Code history carries tokens but no price.
 */
export function UsageDashboard() {
  const { log, loaded, importing, importError } = useUsageLog();
  useEffect(() => {
    void useUsageLog.getState().load();
  }, []);
  const summary = useMemo(() => summarize(log, WINDOW_DAYS, Date.now()), [log]);
  const peakDay = Math.max(1, ...summary.byDay.map((d) => d.tokens));
  const peakModel = Math.max(1, summary.byModel[0]?.tokens ?? 0);

  const importButton = (
    <Button
      variant={log.buckets.length === 0 ? 'primary' : 'secondary'}
      size="sm"
      onClick={() => void useUsageLog.getState().importClaudeHistory()}
      disabled={importing}
    >
      <RefreshCw size={13} strokeWidth={2} className={cn(importing && 'animate-spin')} />
      {log.historyImportedAt ? 'Import Claude Code history again' : 'Import Claude Code history'}
    </Button>
  );

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="mx-auto flex max-w-5xl flex-col gap-4">
        <header className="flex items-start justify-between gap-4">
          <div>
            <h1 className="font-display text-xl font-semibold tracking-tight text-fg-base">Usage</h1>
            <p className="mt-1 max-w-2xl font-display text-sm leading-relaxed text-fg-muted">
              How much Claude Code has done for you. Tokens are the small pieces of text Claude
              reads and writes, so more tokens means more of your plan used. Counted from Claude
              Code sessions run in Arc{log.historyImportedAt ? ', plus your imported history' : ''}.
            </p>
          </div>
          {log.buckets.length > 0 && importButton}
        </header>

        {importError && <ErrorNote error={importError} />}

        {!loaded ? (
          <p className="font-display text-sm text-fg-muted">Loading usage…</p>
        ) : log.buckets.length === 0 ? (
          <EmptyState
            icon={BarChart3}
            title="No usage yet"
            body="Usage is counted as you use Claude Code in Arc. To see what you've used before, import your past Claude Code history."
            className="h-auto py-16"
          >
            {importButton}
          </EmptyState>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              <Stat label="Total tokens" value={formatTokens(summary.totalTokens)} />
              <Stat label="Tokens read" value={formatTokens(summary.input)} />
              <Stat label="Tokens written" value={formatTokens(summary.output)} />
              <Stat label="Sessions" value={summary.sessions.toLocaleString()} />
              <Stat
                label="Cost"
                value={formatCost(summary.costUsd)}
                hint="Only sessions run in Arc have a price. Imported history counts tokens only."
              />
            </div>

            <Section title={`Tokens per day, last ${WINDOW_DAYS} days`}>
              <p className="font-display text-2xs tabular-nums text-fg-subtle">
                {summary.byDay.some((d) => d.tokens > 0)
                  ? `Busiest day: ${formatTokens(peakDay)} tokens`
                  : `Nothing in the last ${WINDOW_DAYS} days`}
              </p>
              <div className="flex h-28 items-end gap-1" role="img" aria-label={`Tokens per day over the last ${WINDOW_DAYS} days`}>
                {summary.byDay.map((d) => (
                  <div
                    key={d.day}
                    title={`${shortDate(d.day)}: ${formatTokens(d.tokens)} tokens`}
                    className={cn('flex-1 rounded-sm', d.tokens > 0 ? 'bg-accent' : 'bg-surface-2')}
                    style={{ height: `${Math.max(2, (d.tokens / peakDay) * 100)}%` }}
                  />
                ))}
              </div>
              {summary.byDay.length > 0 && (
                <div className="flex justify-between font-display text-2xs text-fg-subtle">
                  <span>{shortDate(summary.byDay[0]!.day)}</span>
                  <span>Today</span>
                </div>
              )}
            </Section>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <Section title="Tokens by model">
                {summary.byModel.map((m) => (
                  <div key={m.model} className="flex flex-col gap-1">
                    <div className="flex justify-between gap-3 font-display text-xs">
                      <span className="truncate text-fg-base">{m.model}</span>
                      <span className="shrink-0 tabular-nums text-fg-muted">
                        {formatTokens(m.tokens)} tokens · {formatCost(m.costUsd)}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-surface-2">
                      <div
                        className="h-full rounded-full bg-accent"
                        style={{ width: `${Math.max(1, (m.tokens / peakModel) * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </Section>
              <Section title="Busiest sessions">
                {summary.topSessions.map((s) => (
                  <div key={s.sessionId} className="flex justify-between gap-3 font-display text-xs">
                    <span className="truncate text-fg-base" title={s.cwd}>
                      {s.cwd.split(/[\\/]/).filter(Boolean).pop() || s.sessionId.slice(0, 8)}
                    </span>
                    <span className="shrink-0 tabular-nums text-fg-muted">
                      {formatTokens(s.tokens)} tokens · {formatCost(s.costUsd)}
                    </span>
                  </div>
                ))}
              </Section>
            </div>

            <p className="font-display text-2xs text-fg-subtle">
              Wingman spend is tracked by Wingman itself and shown in its panel.
            </p>
          </>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl bg-bg-panel p-3" title={hint}>
      <div className="font-display text-2xs text-fg-muted">{label}</div>
      <div className="font-display text-lg font-semibold tabular-nums tracking-tight text-fg-base">
        {value}
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-xl bg-bg-panel p-4">
      <h2 className="font-display text-sm font-semibold text-fg-base">{title}</h2>
      {children}
    </section>
  );
}
