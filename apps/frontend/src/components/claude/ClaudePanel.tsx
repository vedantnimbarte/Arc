import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileDiff,
  Maximize2,
  Plus,
  RotateCw,
  ShieldAlert,
  ShieldQuestion,
  Sparkles,
  Square,
  Wrench,
  X,
} from 'lucide-react';
import { cn } from '../../lib/cn';
import { ChatMarkdown } from '../ChatMarkdown';
import { Button, ErrorNote } from '../ui';
import { diffStat, useClaudeCode, type ClaudeChatItem, type ClaudeSessionHook } from '../../state/claudeCode';
import type { ClaudePermissionMode } from '../../lib/tauri';
import { useFiles } from '../../state/files';
import { expandToWindow } from '../../state/acpAgents';
import { SlashHints, completeSlash, slashAria, stepSlash } from './SlashHints';
import { gitDiffTrees, gitSnapshotTree, isTauri } from '../../lib/tauri';
import { parseNumstat } from '../../lib/agentRuns';
import { explainChangesPrompt } from '../../lib/agentPrompt';
import { copyText } from '../../lib/clipboard';
import { useSettings } from '../../state/settings';
import { MODE_OPTIONS, RISKY_MODES } from './ClaudeSettings';
import { agentErrorMessage, basename, groupTools, relativeTo, toolLine } from './toolRows';

export { basename, relativeTo };

/** Claude Code's documented install command. */
const CLAUDE_INSTALL = 'npm install -g @anthropic-ai/claude-code';

/** Shown in an empty conversation; clicking one fills the composer. */
export const EXAMPLE_PROMPTS = [
  'Explain how this project is organised and where to start reading',
  'Run the tests and fix anything that fails',
  'Add a section to the README on how to run this locally',
];

/** A permission mode as Settings names it ("Accept edits", not `acceptEdits`). */
export function modeName(mode: string): string {
  return MODE_OPTIONS.find((o) => o.value === mode)?.label ?? mode;
}

/**
 * Claude Code chat, backed by the user's own `claude` CLI.
 *
 * Renders the CLI's typed event stream rather than terminal output: assistant
 * text as it is written, foldable reasoning, one row per tool call with its
 * result. That is the whole reason this exists next to the AI CLI launcher —
 * the launcher gives you Claude's TUI in a tab, this gives you its work as
 * reviewable UI.
 *
 * "Not installed" is a normal state, not an error: Arc does not require Claude
 * Code, so it renders a quiet hint.
 */
export function ClaudePanel() {
  const status = useClaudeCode((s) => s.status);
  const detect = useClaudeCode((s) => s.detect);
  const mode = useSettings((s) => s.claudePermissionMode);

  // Probe once on mount. The CLI can be installed while Arc is running, and a
  // PATH lookup is cheap enough not to need caching across panel opens.
  useEffect(() => {
    if (status === 'checking') void detect();
  }, [status, detect]);

  if (status === 'checking') {
    return (
      <p role="status" className="px-3 py-3 font-display text-xs text-fg-muted">
        Looking for Claude Code…
      </p>
    );
  }

  if (status === 'unavailable') return <NotInstalled onRetry={() => void detect()} />;

  return (
    <SessionChat
      store={useClaudeCode}
      agent="Claude Code"
      mode={mode}
      onExpand={() => expandToWindow(useClaudeCode, { title: 'Claude Code' })}
    />
  );
}

/** What to do when the agent's CLI isn't on this machine. `agent` unset means
 *  Claude Code, whose install command Arc knows; other agents each have their
 *  own installer. */
export function NotInstalled({
  agent,
  onRetry,
  roomy = false,
}: {
  agent?: string;
  onRetry: () => void;
  roomy?: boolean;
}) {
  const name = agent ?? 'Claude Code';
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
      <Sparkles size={roomy ? 20 : 18} strokeWidth={1.6} className="text-fg-subtle" aria-hidden />
      <p className={cn('font-display font-semibold text-fg-base', roomy ? 'text-base' : 'text-sm')}>
        {name} isn&rsquo;t installed
      </p>
      {agent ? (
        <p className="max-w-sm font-display text-xs leading-relaxed text-fg-muted">
          Install {agent} and sign in to it once, then check again. Arc uses your existing login.
        </p>
      ) : (
        <>
          <p className="max-w-sm font-display text-xs leading-relaxed text-fg-muted">
            Install it from a terminal, then run <code className="font-mono">claude</code> once to
            sign in. Arc uses that login; there is nothing else to set up.
          </p>
          <button
            type="button"
            onClick={() => copyText(CLAUDE_INSTALL, 'Command')}
            title="Copy the install command"
            className="selectable flex max-w-full items-center gap-2 rounded-md bg-bg-base px-3 py-1.5 font-mono text-xs text-fg-base transition-colors hover:bg-bg-hover"
          >
            <span className="truncate">{CLAUDE_INSTALL}</span>
            <Copy size={12} strokeWidth={2} className="shrink-0 text-fg-subtle" aria-hidden />
          </button>
        </>
      )}
      <Button size="sm" variant="ghost" icon={RotateCw} onClick={onRetry} className="mt-1">
        Check again
      </Button>
    </div>
  );
}

/** Example prompts for an empty conversation. */
export function ExamplePrompts({ onPick, roomy = false }: { onPick: (text: string) => void; roomy?: boolean }) {
  return (
    <ul className={cn('flex flex-col', roomy ? 'mt-3 gap-1.5' : 'mt-2 gap-1')}>
      {EXAMPLE_PROMPTS.map((p) => (
        <li key={p}>
          <button
            type="button"
            onClick={() => onPick(p)}
            className={cn(
              'w-full rounded-md bg-surface-1 text-left font-display text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg-base',
              roomy ? 'px-3 py-2 text-sm' : 'px-2.5 py-1.5 text-xs',
            )}
          >
            {p}
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * One agent conversation in the sidebar: transcript, permission prompt,
 * edited-file review and composer. Shared by Claude Code and every ACP agent,
 * whose stores all come from `sessionSlice`.
 *
 * `mode` is Claude's permission mode, shown as a badge; ACP agents apply their
 * own permission settings and have none to show.
 */
export function SessionChat({
  store,
  agent,
  mode,
  onExpand,
  pickers,
}: {
  store: ClaudeSessionHook;
  agent: string;
  mode?: string;
  /** Move this conversation into a window in the main area. */
  onExpand?: () => void;
  /** The agent's own settings (model, mode, …), shown above the composer. */
  pickers?: ReactNode;
}) {
  const chat = store((s) => s.chat);
  const streaming = store((s) => s.streaming);
  const usage = store((s) => s.usage);
  const costUsd = store((s) => s.costUsd);
  const denials = store((s) => s.denials);
  const pending = store((s) => s.pending);
  const send = store((s) => s.send);
  const cancel = store((s) => s.cancel);
  const newChat = store((s) => s.newChat);

  const root = useFiles((s) => s.root);

  const [text, setText] = useState('');
  const [slashSel, setSlashSel] = useState(0);
  const slashId = useId();
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Follow the tail while a turn streams — but only when already near the
  // bottom, so scrolling up to read an earlier tool result isn't yanked away.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    if (nearBottom) el.scrollTop = el.scrollHeight;
  }, [chat, pending]);

  const submit = () => {
    const t = text.trim();
    if (!t || streaming) return;
    setText('');
    void send(t);
  };

  const risky = !!mode && RISKY_MODES.includes(mode as ClaudePermissionMode);
  const tokens = usage
    ? `${usage.input.toLocaleString()} tokens in, ${usage.output.toLocaleString()} out` +
      (usage.cacheRead > 0 ? `, ${usage.cacheRead.toLocaleString()} from cache` : '')
    : '';

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1.5 px-2 py-1.5">
        <span
          className="min-w-0 flex-1 truncate font-display text-xs text-fg-muted"
          title={root ? `${agent} works in ${root}` : 'No folder open'}
        >
          {root ? basename(root) : 'No folder open'}
        </span>
        {/* The permission mode decides whether Claude can write to the repo
            without asking, so it stays on screen rather than only in Settings. */}
        {mode && (
          <span
            className={cn(
              'shrink-0 rounded bg-surface-1 px-1.5 py-0.5 font-display text-2xs',
              risky ? 'text-status-warn' : 'text-fg-muted',
            )}
            title={`Permission mode: ${modeName(mode)}. Change it in Settings → Claude Code.`}
          >
            {modeName(mode)}
          </span>
        )}
        <button
          type="button"
          onClick={newChat}
          disabled={streaming}
          title="New conversation"
          aria-label="New conversation"
          className="shrink-0 rounded p-1 text-fg-subtle transition-colors hover:bg-surface-2 hover:text-fg-base disabled:opacity-40"
        >
          <Plus size={12} strokeWidth={2.2} />
        </button>
        {onExpand && (
          <button
            type="button"
            onClick={onExpand}
            // Mid-turn, the stream is bound to this panel's store.
            disabled={streaming}
            title="Open in a window"
            aria-label="Open in a window"
            className="shrink-0 rounded p-1 text-fg-subtle transition-colors hover:bg-surface-2 hover:text-fg-base disabled:opacity-40"
          >
            <Maximize2 size={12} strokeWidth={2.2} />
          </button>
        )}
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {chat.length === 0 && !pending ? (
          <div className="px-1 py-4">
            <p className="font-display text-sm text-fg-base">What should {agent} do?</p>
            <p className="mt-1 font-display text-xs leading-relaxed text-fg-muted">
              Describe it in plain words. It reads and edits files in the open folder, and every file
              it changes shows up below for review.
            </p>
            <ExamplePrompts
              onPick={(t) => {
                setText(t);
                inputRef.current?.focus();
              }}
            />
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <Transcript chat={chat} root={root} />
            {streaming && !pending && (
              <span className="animate-pulse-soft px-1 font-display text-xs text-fg-muted motion-reduce:animate-none">
                Working…
              </span>
            )}
          </div>
        )}
        {pending && <PermissionPrompt store={store} />}
      </div>

      {/* A denial is silent otherwise: the turn just ends without the work
          done, which reads as Claude declining rather than Arc's mode. */}
      {denials.length > 0 && (
        <div className="flex shrink-0 items-start gap-1.5 bg-bg-panel px-2 py-1.5 font-display text-xs text-status-warn">
          <ShieldAlert size={12} strokeWidth={2} className="mt-px shrink-0" aria-hidden />
          <span className="min-w-0 break-words">
            Blocked by {mode ? `the ${modeName(mode)} mode` : 'permissions'}: {denials.join(', ')}
          </span>
        </div>
      )}

      <EditedFiles store={store} />

      <div className="shrink-0 px-2 py-2">
        {pickers && <div className="mb-1.5 flex flex-wrap gap-1">{pickers}</div>}
        <div className="relative flex items-end gap-1 rounded-md bg-surface-1 px-1.5 py-1 ring-accent/50 focus-within:ring-1">
          <SlashHints text={text} onPick={setText} id={slashId} active={slashSel} />
          <textarea
            ref={inputRef}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setSlashSel(0);
            }}
            {...slashAria(text, slashId, slashSel)}
            onKeyDown={(e) => {
              const step = stepSlash(text, slashSel, e.key);
              if (step !== null) {
                e.preventDefault();
                setSlashSel(step);
                return;
              }
              const completed = e.key === 'Tab' ? completeSlash(text, slashSel) : null;
              if (completed) {
                e.preventDefault();
                setText(completed);
              } else if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            rows={2}
            spellCheck={false}
            disabled={streaming}
            placeholder={
              pending
                ? 'Waiting on your answer above…'
                : streaming
                  ? `${agent} is working…`
                  : `Ask ${agent}… (/ for commands)`
            }
            aria-label={`Message ${agent}`}
            className="min-w-0 flex-1 resize-none bg-transparent px-1 py-0.5 font-display text-xs text-fg-base placeholder:text-fg-subtle focus:outline-none disabled:opacity-60"
          />
          {streaming ? (
            <button
              type="button"
              onClick={() => void cancel()}
              aria-label="Stop this turn"
              title="Stop"
              className="mb-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-surface-2 text-fg-muted transition-all hover:text-status-err active:scale-95 motion-reduce:transform-none"
            >
              <Square size={10} strokeWidth={2.6} />
            </button>
          ) : (
            <button
              type="button"
              onClick={submit}
              disabled={!text.trim()}
              aria-label={`Send to ${agent}`}
              title="Send (Enter)"
              className={cn(
                'mb-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition-all active:scale-95 motion-reduce:transform-none',
                text.trim() ? 'surface-silver' : 'bg-surface-1 text-fg-subtle',
              )}
            >
              <ArrowUp size={12} strokeWidth={2.3} />
            </button>
          )}
        </div>
        {/* What this conversation has cost, straight from the CLI's own
            per-turn accounting; token counts are there on hover. */}
        {(costUsd > 0 || usage) && (
          <div className="mt-1 px-1 text-right font-display text-2xs tabular-nums text-fg-muted" title={tokens}>
            {costUsd > 0 ? `$${costUsd.toFixed(4)} spent` : tokens}
          </div>
        )}
      </div>
      <TurnStatus agent={agent} streaming={streaming} asking={!!pending} />
    </div>
  );
}

/**
 * Says a turn's start and end to screen readers, and when the agent stops to
 * ask — not each streamed token. Always mounted, since a live region that
 * appears with its first message often isn't announced.
 */
export function TurnStatus({
  agent,
  streaming,
  asking,
}: {
  agent: string;
  streaming: boolean;
  asking: boolean;
}) {
  const [message, setMessage] = useState('');
  const was = useRef(streaming);
  useEffect(() => {
    if (was.current === streaming) return;
    was.current = streaming;
    setMessage(streaming ? `${agent} is working` : `${agent} finished`);
  }, [streaming, agent]);
  useEffect(() => {
    if (asking) setMessage(`${agent} is asking for permission`);
  }, [asking, agent]);
  return (
    <div role="status" aria-live="polite" className="sr-only">
      {message}
    </div>
  );
}

/**
 * The approve/deny prompt for one tool call.
 *
 * This is the half of the permission story that a preset mode can't do: the
 * CLI blocks on a `can_use_tool` control request, and until it gets an answer
 * nothing else happens in the turn. So the prompt is deliberately loud, sits
 * where the next message would appear, and shows the actual command or path
 * rather than just the tool name — "allow Bash?" is not a decision anyone can
 * make, and `rm -rf build` is.
 *
 * There is no third "always allow" option on purpose: persisting a rule is the
 * CLI's own settings file to own, and a per-session allowlist Arc invented
 * would silently diverge from what `claude` does in a terminal.
 */
function PermissionPrompt({ store }: { store: ClaudeSessionHook }) {
  const pending = store((s) => s.pending);
  const respond = store((s) => s.respond);
  if (!pending) return null;

  return (
    <div
      role="group"
      aria-label="Permission request"
      className="mt-2 rounded-md bg-bg-panel px-2.5 py-2.5 ring-1 ring-status-warn/45"
    >
      <div className="flex items-start gap-1.5">
        <ShieldQuestion size={13} strokeWidth={2} className="mt-px shrink-0 text-status-warn" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-display text-xs text-fg-base">
            Allow <span className="font-semibold">{pending.title || pending.tool}</span>?
          </p>
          {pending.description && (
            <p className="mt-0.5 font-display text-xs leading-relaxed text-fg-muted">{pending.description}</p>
          )}
          {pending.summary && (
            <pre className="selectable mt-1.5 max-h-32 overflow-auto whitespace-pre-wrap break-all rounded bg-bg-base px-2 py-1 font-mono text-2xs leading-relaxed text-fg-base">
              {pending.summary}
            </pre>
          )}
        </div>
      </div>
      <div className="mt-2 flex justify-end gap-1.5">
        <Button size="sm" variant="ghost" icon={X} onClick={() => void respond(false)}>
          Deny
        </Button>
        <Button
          size="sm"
          variant="primary"
          icon={Check}
          // Autofocused so Enter answers the prompt: the composer is disabled
          // while blocked, so this is the only thing the key could mean.
          autoFocus
          onClick={() => void respond(true)}
        >
          Allow
        </Button>
      </div>
    </div>
  );
}

/**
 * Review strip for the files Claude wrote.
 *
 * Claude Code edits the working tree in place, so there is no worktree to
 * diff and nothing to snapshot — the change is already sitting in git. All
 * this needs to do is remember which paths the turn touched and hand each one
 * to Arc's own diff viewer, which then shows it against HEAD exactly as Source
 * Control would.
 */
export function EditedFiles({ store }: { store: ClaudeSessionHook }) {
  const files = store((s) => s.editedFiles);
  const open = store((s) => s.openEditedFile);
  const send = store((s) => s.send);
  const streaming = store((s) => s.streaming);
  // A Claude window carries its own folder; the panel works in the file tree's.
  const windowCwd = store((s) => (s as { cwd?: string | null }).cwd ?? null);
  const treeRoot = useFiles((s) => s.root);
  const root = windowCwd ?? treeRoot;
  const [collapsed, setCollapsed] = useState(false);
  const listId = useId();
  const stats = useLineStats(root, files);

  if (files.length === 0) return null;

  const statFor = (path: string) =>
    root ? stats?.get(relativeTo(root, path).replace(/\\/g, '/')) : undefined;
  const changed = files.map((f) => {
    const s = statFor(f.path);
    return { path: root ? relativeTo(root, f.path) : f.path, added: s?.added ?? 0, removed: s?.removed ?? 0 };
  });
  const totalAdded = changed.reduce((sum, f) => sum + f.added, 0);
  const totalRemoved = changed.reduce((sum, f) => sum + f.removed, 0);

  return (
    <div className="shrink-0 bg-bg-panel">
      <div className="flex items-center">
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          aria-expanded={!collapsed}
          aria-controls={listId}
          className="flex min-w-0 flex-1 items-center gap-1 px-2 py-1.5 font-display text-xs text-fg-muted transition-colors hover:bg-surface-1 hover:text-fg-base"
        >
          {collapsed ? (
            <ChevronRight size={11} strokeWidth={2.2} aria-hidden />
          ) : (
            <ChevronDown size={11} strokeWidth={2.2} aria-hidden />
          )}
          <span>
            {files.length} file{files.length === 1 ? '' : 's'} changed
          </span>
          {stats && (
            <span className="ml-1 font-mono tabular-nums">
              <span className="text-status-ok">+{totalAdded}</span>{' '}
              <span className="text-status-err">−{totalRemoved}</span>
            </span>
          )}
        </button>
        <Button
          size="sm"
          variant="ghost"
          disabled={streaming}
          onClick={() => void send(explainChangesPrompt(changed))}
          title="Ask the agent to explain these edits before you keep them"
          className="mr-1"
        >
          Explain changes
        </Button>
      </div>
      {!collapsed && (
        <ul id={listId} className="max-h-40 overflow-y-auto pb-1">
          {files.map((f) => (
            <li key={f.path}>
              <button
                type="button"
                onClick={() => open(f.path)}
                title={`Open the diff for ${f.path}`}
                className="flex w-full items-center gap-1.5 px-3 py-0.5 text-left transition-colors hover:bg-surface-1"
              >
                <FileDiff size={11} strokeWidth={2} className="shrink-0 text-fg-subtle" aria-hidden />
                <span className="min-w-0 flex-1 truncate font-mono text-2xs text-fg-muted">
                  {basename(f.path)}
                </span>
                {statFor(f.path) && (
                  <span className="shrink-0 font-mono text-2xs tabular-nums">
                    <span className="text-status-ok">+{statFor(f.path)!.added}</span>{' '}
                    <span className="text-status-err">−{statFor(f.path)!.removed}</span>
                  </span>
                )}
                {f.edits > 1 && (
                  <span className="shrink-0 font-display text-2xs text-fg-muted">{f.edits} edits</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Per-file line counts against HEAD for the edited files, keyed by
 *  slash-separated path relative to `root`. Diffing a snapshot tree rather
 *  than the index means files Claude created (still untracked) are counted. */
function useLineStats(
  root: string | null,
  files: readonly { path: string; edits: number }[],
): Map<string, { added: number; removed: number }> | null {
  const [stats, setStats] = useState<Map<string, { added: number; removed: number }> | null>(null);
  const editsKey = files.map((f) => `${f.path}:${f.edits}`).join('|');
  useEffect(() => {
    if (!isTauri || !root || !editsKey) {
      setStats(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const tree = await gitSnapshotTree(root);
        const summary = parseNumstat(await gitDiffTrees(root, 'HEAD', tree, null, true));
        if (cancelled) return;
        setStats(
          new Map(
            summary.files.map((f) => [
              f.path.replace(/\\/g, '/'),
              { added: f.insertions, removed: f.deletions },
            ]),
          ),
        );
      } catch {
        // Not a git repo, or no HEAD yet: the list still works, just unsized.
        if (!cancelled) setStats(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [root, editsKey]);
  return stats;
}

/**
 * A conversation's rows, with runs of the same kind of tool call folded into
 * one line ("Read 3 files"). `roomy` is the window's document layout: prompts
 * on a quiet tone, answers as body text.
 */
export function Transcript({
  chat,
  root,
  roomy = false,
}: {
  chat: readonly ClaudeChatItem[];
  root?: string | null;
  roomy?: boolean;
}) {
  return (
    <>
      {groupTools(chat).map((e) => {
        if (e.kind === 'group') {
          return (
            <div key={e.key} className={roomy ? '-mx-1 text-xs' : undefined}>
              <Fold
                label={<span className="font-display">{e.label}</span>}
                icon={<Wrench size={10} strokeWidth={2} />}
                trailing={e.add + e.del > 0 && <DiffCount add={e.add} del={e.del} />}
              >
                <div className="mt-0.5 flex flex-col gap-0.5 pl-3">
                  {e.items.map((t, i) => (
                    <ChatRow key={i} item={t} root={root} />
                  ))}
                </div>
              </Fold>
            </div>
          );
        }
        const item = e.item;
        if (roomy && item.kind === 'user') {
          return (
            <div key={e.key} className="rounded-lg bg-surface-1 px-3 py-2">
              <ChatMarkdown text={item.text} className="md-roomy text-fg-muted" />
              <AttachmentNames names={item.attachments} />
            </div>
          );
        }
        if (roomy && item.kind === 'assistant')
          return <ChatMarkdown key={e.key} text={item.text} className="md-roomy" />;
        return (
          <div key={e.key} className={roomy ? '-mx-1 text-xs' : undefined}>
            <ChatRow item={item} root={root} />
          </div>
        );
      })}
    </>
  );
}

function DiffCount({ add, del }: { add: number; del: number }) {
  return (
    <span className="shrink-0 font-mono tabular-nums">
      <span className="text-status-ok">+{add}</span> <span className="text-status-err">−{del}</span>
    </span>
  );
}

/** `root`, when given, shortens paths in tool rows to folder-relative ones. */
export function ChatRow({ item, root }: { item: ClaudeChatItem; root?: string | null }) {
  switch (item.kind) {
    case 'user':
      return (
        <div className="rounded-md bg-surface-2 px-2 py-1.5">
          <ChatMarkdown text={item.text} />
          <AttachmentNames names={item.attachments} />
        </div>
      );

    case 'assistant':
      return (
        <div className="px-1">
          <ChatMarkdown text={item.text} />
        </div>
      );

    case 'thinking':
      return <Foldable label="Thinking" body={item.text} markdown />;

    case 'tool': {
      const { verb, detail } = toolLine(item.name, item.input, root);
      const stat = diffStat(item.name, item.input);
      return (
        <Foldable
          label={
            <>
              <span className="font-display">{verb}</span>
              {detail && <span className="ml-1.5 font-mono">{detail}</span>}
              {item.isError && <span className="ml-1.5 font-display">(failed)</span>}
            </>
          }
          icon={<Wrench size={10} strokeWidth={2} />}
          trailing={stat && <DiffCount add={stat.add} del={stat.del} />}
          tone={item.isError ? 'error' : 'normal'}
          body={[
            JSON.stringify(item.input, null, 2),
            item.output ? `\n─────\n${item.output}` : '',
          ].join('')}
        />
      );
    }

    case 'decision':
      return (
        <div
          className={cn(
            'flex items-start gap-1.5 px-1 font-display text-2xs',
            item.allowed ? 'text-fg-muted' : 'text-status-err',
          )}
          title={item.summary}
        >
          {item.allowed ? (
            <Check size={11} strokeWidth={2} className="mt-px shrink-0" aria-hidden />
          ) : (
            <X size={11} strokeWidth={2} className="mt-px shrink-0" aria-hidden />
          )}
          <span className="min-w-0 truncate">
            You {item.allowed ? 'allowed' : 'denied'} {item.tool}
            {item.summary && <span className="font-mono"> · {item.summary}</span>}
          </span>
        </div>
      );

    case 'error':
      return (
        <ErrorNote
          error={item.message}
          message={agentErrorMessage(item.message)}
          className="px-2 py-1.5 text-xs"
        />
      );
  }
}

/** Names of the files attached to a prompt, as quiet chips. */
export function AttachmentNames({ names }: { names?: string[] }) {
  if (!names?.length) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {names.map((n, i) => (
        <span
          key={i}
          className="max-w-[16rem] truncate rounded bg-surface-2 px-1.5 py-0.5 font-mono text-2xs text-fg-muted"
        >
          {n}
        </span>
      ))}
    </div>
  );
}

/** A one-line disclosure: the header row, and `children` once opened. */
function Fold({
  label,
  icon,
  trailing,
  tone = 'normal',
  children,
}: {
  label: ReactNode;
  icon?: ReactNode;
  trailing?: ReactNode;
  tone?: 'normal' | 'error';
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <div className="px-1">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={bodyId}
        className={cn(
          'flex w-full items-center gap-1 rounded px-1 py-0.5 text-2xs transition-colors hover:bg-surface-1',
          tone === 'error' ? 'text-status-err' : 'text-fg-muted',
        )}
      >
        {open ? (
          <ChevronDown size={10} strokeWidth={2.2} className="shrink-0" aria-hidden />
        ) : (
          <ChevronRight size={10} strokeWidth={2.2} className="shrink-0" aria-hidden />
        )}
        {icon}
        <span className="min-w-0 flex-1 truncate text-left">{label}</span>
        {trailing}
      </button>
      <div id={bodyId}>{open && children}</div>
    </div>
  );
}

/** Collapsed-by-default disclosure for the noisy rows — reasoning and tool
 *  payloads. Both are useful on demand and overwhelming by default. */
export function Foldable({
  label,
  body,
  icon,
  trailing,
  tone = 'normal',
  markdown = false,
}: {
  label: ReactNode;
  body: string;
  icon?: ReactNode;
  /** Right-aligned extra on the header row (e.g. a diff stat). */
  trailing?: ReactNode;
  tone?: 'normal' | 'error';
  /** Render the body as Markdown (reasoning) rather than raw text (tool I/O). */
  markdown?: boolean;
}) {
  return (
    <Fold
      label={typeof label === 'string' ? <span className="font-display">{label}</span> : label}
      icon={icon}
      trailing={trailing}
      tone={tone}
    >
      {markdown ? (
        <div className="mt-1 max-h-64 overflow-auto rounded bg-bg-base px-2 py-1.5 text-fg-muted">
          <ChatMarkdown text={body} />
        </div>
      ) : (
        <pre className="selectable mt-1 max-h-64 overflow-auto rounded bg-bg-base px-2 py-1.5 font-mono text-2xs leading-relaxed text-fg-muted">
          {body}
        </pre>
      )}
    </Fold>
  );
}
