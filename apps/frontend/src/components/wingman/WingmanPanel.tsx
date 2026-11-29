import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Bot,
  ChevronDown,
  ChevronRight,
  // Aliased: lucide's `History` shadows the DOM `History` interface, and TS
  // then resolves the global instead of the component.
  History as HistoryIcon,
  LayoutGrid,
  Plus,
  ShieldCheck,
  ShieldX,
  Trash2,
  Wrench,
} from 'lucide-react';
import { cn } from '../../lib/cn';
import { ChatMarkdown } from '../ChatMarkdown';
import { Select } from '../Select';
import { pendingReviewCount, useWingman, type ChatItem } from '../../state/wingman';
import { useWorkspace } from '../../state/workspace';
import { askConfirm } from '../../state/confirm';
import { isTauri, settingsWindowOpen } from '../../lib/tauri';
import { Button, EmptyState, ErrorNote } from '../ui';

/**
 * Agent chat, backed by a `wingman serve` session.
 *
 * Renders the typed event stream rather than terminal output: assistant text,
 * foldable reasoning, one row per tool call with its result, and the
 * verification gate's verdict. Token usage sits in the footer because
 * Wingman's whole pitch is that you can see what a turn costs.
 *
 * Disconnected is the common case — ARC does not require Wingman — so this
 * renders a quiet hint, never an error.
 */
export function WingmanPanel() {
  const status = useWingman((s) => s.status);
  const projects = useWingman((s) => s.projects);
  const activeProject = useWingman((s) => s.activeProject);
  const setActiveProject = useWingman((s) => s.setActiveProject);
  const chat = useWingman((s) => s.chat);
  const streaming = useWingman((s) => s.streaming);
  const usage = useWingman((s) => s.usage);
  const send = useWingman((s) => s.send);
  const newChat = useWingman((s) => s.newChat);

  // Board cards, only for the review badge. The run firehose keeps them
  // live (see `connect`), so reading them here costs nothing extra.
  const cards = useWingman((s) => s.cards);
  const pendingReview = useMemo(() => pendingReviewCount(cards), [cards]);

  const cost = useWingman((s) => s.cost);
  const loadCost = useWingman((s) => s.loadCost);
  const loadSessions = useWingman((s) => s.loadSessions);

  const [text, setText] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const historyId = useId();

  // Refresh spend when the panel opens and after each turn settles. Cheap
  // (a read of Wingman's own ledger) and it's the number that goes stale
  // fastest while you're using the panel.
  useEffect(() => {
    if (status === 'connected' && !streaming) void loadCost();
  }, [status, streaming, activeProject, loadCost]);

  const spend = totalSpend(cost);

  // Follow the tail while a turn streams. Only when already near the bottom, so
  // scrolling up to read an earlier tool result isn't yanked away mid-turn.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    if (nearBottom) el.scrollTop = el.scrollHeight;
  }, [chat]);

  if (status !== 'connected') {
    return (
      <EmptyState
        icon={Bot}
        title="Wingman isn’t connected"
        body={
          <>
            Wingman is an optional coding agent that runs alongside Arc. Start it with{' '}
            <code className="font-mono text-xs">wingman serve</code>, then add its address in
            Settings &rarr; Wingman.
          </>
        }
      >
        {isTauri && (
          <Button onClick={() => void settingsWindowOpen('wingman').catch(() => {})}>Open settings</Button>
        )}
      </EmptyState>
    );
  }

  const submit = () => {
    const t = text.trim();
    if (!t || streaming) return;
    setText('');
    void send(t);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1.5 px-2 py-1.5">
        <Select
          value={activeProject ?? ''}
          onChange={setActiveProject}
          ariaLabel="Wingman project"
          mono
          size="compact"
          className="min-w-0 flex-1"
          options={projects.map((p) => ({
            value: p.id,
            label: p.id,
            hint: p.branch ?? undefined,
          }))}
        />
        {/* The board is the other half of Wingman: this panel drives one
            conversation, the board dispatches durable goals across projects.
            Opens as a tab — it's too wide for the sidebar. */}
        <button
          type="button"
          onClick={() => useWorkspace.getState().openWingmanBoard()}
          title={
            pendingReview > 0
              ? `Goals board: ${pendingReview} waiting for your review`
              : 'Goals board: goals Wingman works through on its own'
          }
          aria-label={
            pendingReview > 0
              ? `Pilot board, ${pendingReview} awaiting review`
              : 'Pilot board'
          }
          className="flex items-center gap-1 rounded p-1 text-fg-subtle transition-colors hover:bg-bg-hover hover:text-fg-base"
        >
          <LayoutGrid size={12} strokeWidth={2.2} aria-hidden />
          {pendingReview > 0 && (
            <span
              aria-hidden
              className="rounded bg-status-warn/15 px-1 font-display text-2xs tabular-nums text-status-warn"
            >
              {pendingReview}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => {
            setShowHistory((v) => !v);
            if (!showHistory) void loadSessions();
          }}
          aria-expanded={showHistory}
          aria-controls={showHistory ? historyId : undefined}
          title="Past conversations"
          aria-label="Past conversations"
          className={cn(
            'rounded p-1 transition-colors hover:bg-bg-hover hover:text-fg-base',
            showHistory ? 'bg-surface-3 text-fg-base' : 'text-fg-subtle',
          )}
        >
          <HistoryIcon size={12} strokeWidth={2.2} aria-hidden />
        </button>
        <button
          type="button"
          onClick={newChat}
          title="New conversation"
          aria-label="New conversation"
          className="rounded p-1 text-fg-subtle transition-colors hover:bg-bg-hover hover:text-fg-base"
        >
          <Plus size={12} strokeWidth={2.2} aria-hidden />
        </button>
      </div>

      {showHistory && (
        <div id={historyId} className="shrink-0">
          <SessionList onPick={() => setShowHistory(false)} />
        </div>
      )}
      {/* Announces the turn starting and ending, not each streamed token. */}
      <span role="status" className="sr-only">
        {streaming ? 'Wingman is working' : chat.length > 0 ? 'Wingman finished' : ''}
      </span>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {chat.length === 0 ? (
          <p className="px-1 py-6 text-center font-display text-xs text-fg-muted">
            Ask Wingman about this project, or ask it to make a change.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {chat.map((item, i) => (
              <ChatRow key={i} item={item} />
            ))}
            {streaming && (
              <div className="px-1 font-display text-2xs text-fg-muted" aria-hidden>
                <span className="animate-pulse-soft motion-reduce:animate-none">Working…</span>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="shrink-0 px-2 py-2">
        <div className="flex items-end gap-1 rounded-md bg-bg-base px-1.5 py-1 focus-within:ring-1 focus-within:ring-accent/50">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            rows={2}
            spellCheck={false}
            disabled={streaming}
            placeholder={streaming ? 'Wingman is working…' : 'Ask Wingman…'}
            aria-label="Message Wingman"
            className="min-w-0 flex-1 resize-none bg-transparent px-1 py-0.5 font-display text-xs text-fg-base placeholder:text-fg-subtle focus:outline-none disabled:opacity-60"
          />
          <button
            type="button"
            onClick={submit}
            disabled={streaming || !text.trim()}
            aria-label="Send to Wingman"
            title="Send (Enter)"
            className={cn(
              'mb-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition-all active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100',
              text.trim() && !streaming
                ? 'bg-accent text-[#0d1a26]'
                : 'bg-surface-1 text-fg-subtle',
            )}
          >
            <ArrowUp size={12} strokeWidth={2.3} aria-hidden />
          </button>
        </div>
        <div className="mt-1 flex items-center justify-between gap-2 px-1 font-display text-2xs tabular-nums text-fg-muted">
          {/* Project spend to date. Wingman's own pitch is that you can see
              what the work costs, so it belongs in view, not behind a menu. */}
          <span title="What Wingman has spent on this project so far">
            {spend !== null ? `$${spend.toFixed(2)} spent` : ''}
          </span>
          {usage && (
            <span className="flex gap-2">
              <span title="Tokens sent to the model">in {usage.input.toLocaleString()}</span>
              <span title="Tokens the model wrote">out {usage.output.toLocaleString()}</span>
              {usage.cacheRead > 0 && (
                <span title="Tokens served from cache">
                  cached {usage.cacheRead.toLocaleString()}
                </span>
              )}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Pull a dollar total out of `wingman cost --json`.
 *
 * The shape is the daemon's and ARC only wants one number from it, so this
 * probes the plausible keys rather than typing the whole payload — a schema
 * ARC doesn't own is a schema ARC shouldn't mirror. Returns null when nothing
 * matches, and the footer then shows nothing rather than `$0.00`, which would
 * read as "this was free".
 */
function totalSpend(cost: unknown): number | null {
  if (!cost || typeof cost !== 'object') return null;
  const c = cost as Record<string, unknown>;
  for (const key of ['total_usd', 'usd', 'total', 'total_cost']) {
    const v = c[key];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return null;
}

/** Past conversations for the active project. Wingman stores each transcript
 *  as a file, so these survive daemon restarts — resuming continues the real
 *  history, not a fresh context that merely looks similar. */
function SessionList({ onPick }: { onPick: () => void }) {
  const sessions = useWingman((s) => s.sessions);
  const loading = useWingman((s) => s.sessionsLoading);
  const activeId = useWingman((s) => s.sessionId);
  const resume = useWingman((s) => s.resumeSession);
  const forget = useWingman((s) => s.forgetSession);

  if (loading && sessions.length === 0) {
    return (
      <p role="status" className="bg-bg-chrome px-2 py-2 font-display text-2xs text-fg-muted">
        Loading…
      </p>
    );
  }
  if (sessions.length === 0) {
    return (
      <p className="bg-bg-chrome px-2 py-2 font-display text-2xs text-fg-muted">
        No past conversations yet.
      </p>
    );
  }

  return (
    <ul className="max-h-48 shrink-0 overflow-y-auto bg-bg-chrome">
      {sessions.map((s) => (
        <li key={s.session_id} className="group flex items-center gap-1 px-1.5 py-0.5">
          <button
            type="button"
            onClick={() => {
              void resume(s.session_id);
              onPick();
            }}
            aria-current={s.session_id === activeId || undefined}
            title={s.model ? `${s.model} · ${s.turns} turn(s)` : `${s.turns} turn(s)`}
            className={cn(
              'min-w-0 flex-1 rounded px-1 py-1 text-left transition-colors hover:bg-bg-hover',
              s.session_id === activeId && 'bg-surface-3',
            )}
          >
            <span className="block truncate font-display text-2xs text-fg-base">
              {s.first_prompt || 'Untitled conversation'}
            </span>
            <span className="block truncate font-display text-2xs text-fg-muted">
              {[s.model, `${s.turns} turn${s.turns === 1 ? '' : 's'}`]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </button>
          <button
            type="button"
            onClick={async () => {
              const ok = await askConfirm({
                title: 'Delete this conversation?',
                body: "Wingman removes its saved transcript. This can't be undone.",
                confirmLabel: 'Delete',
                destructive: true,
              });
              if (ok) void forget(s.session_id);
            }}
            title="Delete this conversation"
            aria-label="Forget this conversation"
            className="shrink-0 rounded p-1 text-fg-subtle opacity-0 transition-opacity hover:bg-bg-hover hover:text-status-err group-hover:opacity-100 focus-visible:opacity-100"
          >
            <Trash2 size={10} strokeWidth={2} aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

function ChatRow({ item }: { item: ChatItem }) {
  switch (item.kind) {
    case 'user':
      return (
        <div className="rounded-md bg-surface-2 px-2 py-1.5">
          <ChatMarkdown text={item.text} />
        </div>
      );

    case 'assistant':
      return (
        <div className="px-1">
          <ChatMarkdown text={item.text} />
        </div>
      );

    case 'thinking':
      return <Foldable label="Reasoning" body={item.text} markdown />;

    case 'tool':
      return (
        <Foldable
          label={item.name}
          icon={<Wrench size={10} strokeWidth={2} aria-hidden />}
          tone={item.isError ? 'error' : 'normal'}
          body={[
            JSON.stringify(item.input, null, 2),
            item.output ? `\n─────\n${item.output}` : '',
          ].join('')}
        />
      );

    case 'verification':
      return (
        <div
          className={cn(
            'flex items-start gap-1.5 rounded-md px-2 py-1.5 font-display text-2xs',
            item.passed ? 'text-status-ok' : 'text-status-err',
          )}
        >
          {item.passed ? (
            <ShieldCheck size={11} strokeWidth={2} className="mt-px shrink-0" aria-hidden />
          ) : (
            <ShieldX size={11} strokeWidth={2} className="mt-px shrink-0" aria-hidden />
          )}
          <span className="min-w-0 break-words">{item.summary || (item.passed ? 'Checks passed' : 'Checks failed')}</span>
        </div>
      );

    case 'error':
      return (
        <ErrorNote error={item.message} />
      );
  }
}

/** Collapsed-by-default disclosure for the noisy rows — reasoning and tool
 *  payloads. Both are useful on demand and overwhelming by default. */
function Foldable({
  label,
  body,
  icon,
  tone = 'normal',
  markdown = false,
}: {
  label: string;
  body: string;
  icon?: React.ReactNode;
  tone?: 'normal' | 'error';
  /** Render the body as Markdown (reasoning) rather than raw text (tool I/O). */
  markdown?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <div className="px-1">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={open ? bodyId : undefined}
        className={cn(
          'flex w-full items-center gap-1 rounded px-1 py-0.5 font-display text-2xs transition-colors hover:bg-bg-hover',
          tone === 'error' ? 'text-status-err' : 'text-fg-muted',
        )}
      >
        {open ? (
          <ChevronDown size={10} strokeWidth={2.2} aria-hidden />
        ) : (
          <ChevronRight size={10} strokeWidth={2.2} aria-hidden />
        )}
        {icon}
        <span className="truncate">{label}</span>
      </button>
      {open && markdown && (
        <div id={bodyId} className="mt-1 max-h-64 overflow-auto rounded bg-bg-base px-2 py-1.5 text-fg-muted">
          <ChatMarkdown text={body} />
        </div>
      )}
      {open && !markdown && (
        <pre id={bodyId} className="mt-1 max-h-64 overflow-auto rounded bg-bg-base px-2 py-1.5 font-mono text-2xs leading-relaxed text-fg-muted">
          {body}
        </pre>
      )}
    </div>
  );
}
