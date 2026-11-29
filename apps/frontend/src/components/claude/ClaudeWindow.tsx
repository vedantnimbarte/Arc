import { useEffect, useRef, useState } from 'react';
import { ChevronDown, FolderOpen, PanelLeftOpen, ShieldAlert } from 'lucide-react';
import { cn } from '../../lib/cn';
import {
  AI_CLIS,
  acpSessionsList,
  claudeSessionsList,
  fsPickFolder,
  isTauri,
  type AiCliId,
  type ClaudePermissionMode,
  type ClaudeSessionMeta,
} from '../../lib/tauri';
import { acpTransport, useAcpAgents } from '../../state/acpAgents';
import {
  claudeWindow,
  disposeClaudeWindow,
  useClaudeCode,
  type ClaudeWindowPrefs,
} from '../../state/claudeCode';
import { useSettings } from '../../state/settings';
import { useFiles } from '../../state/files';
import { useWorkspace } from '../../state/workspace';
import {
  EditedFiles,
  ExamplePrompts,
  NotInstalled,
  Transcript,
  TurnStatus,
  basename,
  modeName,
} from './ClaudePanel';
import { ClaudeComposer } from './ClaudeComposer';
import { AgentConfigPickers } from './AgentConfigPickers';
import { ClaudeHistoryRail, sessionLabel } from './ClaudeHistoryRail';

/** Window stores whose saved conversation has been reopened (or didn't need
 *  to be). */
const restored = new WeakSet<object>();

interface WindowBlob extends ClaudeWindowPrefs {
  sessionId: string | null;
}

/** The tab's saved blob, failing closed to Settings defaults — a corrupt blob
 *  should open a fresh window, not a broken one. */
function parseBlob(json: string | undefined): WindowBlob {
  const s = useSettings.getState();
  let o: Partial<WindowBlob> = {};
  try {
    o = JSON.parse(json ?? '{}') as Partial<WindowBlob>;
  } catch {
    /* defaults below */
  }
  return {
    provider: typeof o.provider === 'string' ? o.provider : undefined,
    cwd: typeof o.cwd === 'string' ? o.cwd : useFiles.getState().root,
    sessionId: typeof o.sessionId === 'string' ? o.sessionId : null,
    model: typeof o.model === 'string' ? o.model : s.claudeModel,
    permissionMode: (typeof o.permissionMode === 'string'
      ? o.permissionMode
      : s.claudePermissionMode) as ClaudePermissionMode,
    sidebarHidden: o.sidebarHidden === true,
  };
}

/**
 * Claude Code as a full window: a conversation per window, the folder's
 * history on the left, and a composer that doubles as the approval card.
 * Each window is an independent session — its own folder, model and
 * permission mode — so several can run side by side.
 */
export function ClaudeWindow({ tabId }: { tabId: string }) {
  const [initial] = useState(() =>
    parseBlob(useWorkspace.getState().tabs.find((t) => t.id === tabId)?.apiClientState),
  );
  // Set for an ACP agent's window (OpenCode, Gemini, …); unset for Claude Code.
  const provider = initial.provider;
  const agent = provider ? (AI_CLIS[provider as AiCliId] ?? provider) : undefined;
  const [store] = useState(() =>
    claudeWindow(tabId, initial, provider ? acpTransport(provider) : undefined),
  );

  const claudeStatus = useClaudeCode((s) => s.status);
  const detectClaude = useClaudeCode((s) => s.detect);
  const acpStatus = useAcpAgents((s) => s.status);
  const acpInstalled = useAcpAgents((s) => s.providers.some((p) => p.id === provider));
  const detectAcp = useAcpAgents((s) => s.detect);
  const status = !provider
    ? claudeStatus
    : acpStatus === 'checking'
      ? 'checking'
      : acpInstalled
        ? 'ready'
        : 'unavailable';
  const detect = provider ? detectAcp : detectClaude;

  const cwd = store((s) => s.cwd);
  const sessionId = store((s) => s.sessionId);
  const chat = store((s) => s.chat);
  const streaming = store((s) => s.streaming);
  const pending = store((s) => s.pending);
  const denials = store((s) => s.denials);
  const costUsd = store((s) => s.costUsd);
  const hidden = store((s) => s.sidebarHidden);
  const mode = store((s) => s.permissionMode);

  const [sessions, setSessions] = useState<ClaudeSessionMeta[]>([]);
  // Claude always has history; an ACP agent only if it supports `session/list`.
  const [listable, setListable] = useState(!provider);
  const [opening, setOpening] = useState(false);
  const [refresh, setRefresh] = useState(0);
  // An example prompt picked from the empty state, for the composer to take.
  const [seed, setSeed] = useState<{ text: string } | undefined>();
  const scrollRef = useRef<HTMLDivElement>(null);
  const remote = !!cwd?.startsWith('ssh://');

  useEffect(() => {
    if (status === 'checking') void detect();
  }, [status, detect]);

  // Persist the window's prefs with its tab, only when they actually change —
  // the store also changes on every streamed token.
  useEffect(() => {
    let last = '';
    return store.subscribe((s) => {
      const next = JSON.stringify({
        provider,
        cwd: s.cwd,
        sessionId: s.sessionId,
        model: s.model,
        permissionMode: s.permissionMode,
        sidebarHidden: s.sidebarHidden,
      });
      if (next === last) return;
      last = next;
      useWorkspace.getState().setApiClientState(tabId, next);
    });
  }, [store, tabId, provider]);

  // Reopen the conversation this tab was showing. The store already holds its
  // id (seeded from the tab), so "nothing loaded yet" is an empty transcript —
  // a window that took over a live conversation arrives with one. Once per
  // store: StrictMode runs effects twice, and two ACP loads would start two
  // agents on one session.
  useEffect(() => {
    if (restored.has(store)) return;
    restored.add(store);
    if (initial.sessionId && initial.cwd && store.getState().chat.length === 0) {
      setOpening(true);
      void store
        .getState()
        .loadSession(initial.cwd, initial.sessionId)
        .finally(() => setOpening(false));
    }
  }, [initial, store]);

  // Portals stay mounted while their tab exists, so an unmount with the tab
  // gone is a close. (StrictMode's rehearsal unmount leaves the tab in place.)
  useEffect(
    () => () => {
      setTimeout(() => {
        if (!useWorkspace.getState().tabs.some((t) => t.id === tabId)) disposeClaudeWindow(tabId);
      }, 0);
    },
    [tabId],
  );

  // The folder's history. Refetched when a turn starts or ends, since that's
  // when the CLI writes a new session or a new title.
  useEffect(() => {
    if (!cwd || remote || !isTauri) {
      setSessions([]);
      return;
    }
    // Listing an ACP agent's history spawns the agent, so only once per turn
    // (at its end) rather than at both ends like Claude's file scan.
    if (provider && (streaming || status !== 'ready')) return;
    let cancelled = false;
    const list: Promise<ClaudeSessionMeta[]> = provider
      ? acpSessionsList(provider, cwd).then((r) => {
          if (!cancelled) setListable(r !== null);
          return (r ?? []).map((s) => ({
            id: s.sessionId,
            title: s.title ?? null,
            firstPrompt: null,
            updatedAt: Date.parse(s.updatedAt ?? '') || 0,
          }));
        })
      : claudeSessionsList(cwd);
    list
      .then((r) => !cancelled && setSessions(r))
      .catch(() => !cancelled && setSessions([]));
    return () => {
      cancelled = true;
    };
  }, [cwd, remote, streaming, refresh, provider, status]);

  // Follow the tail while a turn streams — only when already near the bottom,
  // so scrolling up to read an earlier result isn't yanked away.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 160) el.scrollTop = el.scrollHeight;
  }, [chat, pending]);

  // A freshly opened conversation starts at its end, like any chat.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [sessionId]);

  if (status !== 'ready') {
    return status === 'checking' ? (
      <p role="status" className="flex h-full items-center justify-center font-display text-sm text-fg-muted">
        Looking for {agent ?? 'Claude Code'}…
      </p>
    ) : (
      <NotInstalled agent={agent} onRetry={() => void detect()} roomy />
    );
  }

  const pickFolder = async () => {
    const dir = await fsPickFolder(cwd);
    if (!dir || dir === cwd) return;
    store.getState().newChat();
    store.setState({ cwd: dir });
  };

  const open = (id: string) => {
    if (id === sessionId || !cwd) return;
    // An ACP agent has to start and replay the session, which takes seconds.
    setOpening(true);
    void store
      .getState()
      .loadSession(cwd, id)
      .finally(() => setOpening(false));
  };

  const active = sessions.find((s) => s.id === sessionId);
  const title = active ? sessionLabel(active) : sessionId ? 'Conversation' : 'New chat';
  const empty = chat.length === 0 && !pending;

  return (
    <div className="relative flex h-full min-h-0">
      {!hidden && listable && (
        <ClaudeHistoryRail
          cwd={cwd}
          sessions={sessions}
          activeId={sessionId}
          busy={streaming || opening}
          onOpen={open}
          onNew={() => store.getState().newChat()}
          onDeleted={
            provider
              ? undefined
              : (id) => {
                  if (id === store.getState().sessionId) store.getState().newChat();
                  setRefresh((n) => n + 1);
                }
          }
          onHide={() => store.setState({ sidebarHidden: true })}
        />
      )}
      {hidden && listable && (
        <button
          type="button"
          onClick={() => store.setState({ sidebarHidden: false })}
          aria-label="Show conversations"
          title="Show conversations"
          className="absolute left-2 top-1.5 z-10 flex h-7 w-7 items-center justify-center rounded-md bg-bg-panel text-fg-muted shadow-control transition-colors hover:bg-bg-hover hover:text-fg-base focus-visible:ring-2 focus-visible:ring-accent/85"
        >
          <PanelLeftOpen size={14} strokeWidth={1.9} aria-hidden />
        </button>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header
          className={cn(
            'flex h-10 shrink-0 items-center gap-2 pr-3',
            hidden && listable ? 'pl-11' : 'pl-3',
          )}
        >
          <button
            type="button"
            onClick={() => void pickFolder()}
            disabled={streaming}
            title={
              cwd ? `${agent ?? 'Claude'} works in ${cwd}. Click to change folder.` : 'Choose a folder'
            }
            className="flex h-7 min-w-0 max-w-[40%] shrink-0 items-center gap-1.5 rounded-md px-2 font-display text-sm text-fg-base transition-colors hover:bg-surface-2 disabled:opacity-50"
          >
            <FolderOpen size={13} strokeWidth={1.9} className="shrink-0 text-fg-muted" aria-hidden />
            <span className="truncate">{cwd ? basename(cwd) : 'Choose folder'}</span>
            <ChevronDown size={12} strokeWidth={2} className="shrink-0 text-fg-subtle" aria-hidden />
          </button>
          <span className="min-w-0 flex-1 truncate font-display text-sm text-fg-muted">{title}</span>
          {costUsd > 0 && (
            <span
              className="shrink-0 font-display text-xs tabular-nums text-fg-muted"
              title="Spent on this window's conversations"
            >
              ${costUsd.toFixed(2)}
            </span>
          )}
        </header>

        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[760px] px-6 py-6">
            {remote ? (
              <EmptyNote>
                {agent ?? 'Claude Code'} runs on this machine. Pick a local folder to start.
              </EmptyNote>
            ) : opening && empty ? (
              <EmptyNote>Opening the conversation…</EmptyNote>
            ) : empty ? (
              <EmptyState
                cwd={cwd}
                agent={agent ?? 'Claude Code'}
                recent={sessions.slice(0, 3)}
                onOpen={open}
                onExample={(text) => setSeed({ text })}
              />
            ) : (
              <div className="flex flex-col gap-4">
                <Transcript chat={chat} root={cwd} roomy />
                {streaming && !pending && (
                  <span className="animate-pulse-soft font-display text-sm text-fg-muted motion-reduce:animate-none">
                    Working…
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="mx-auto w-full max-w-[760px] shrink-0 px-6 pb-5">
          {denials.length > 0 && (
            <p className="mb-2 flex items-start gap-1.5 font-display text-xs text-status-warn">
              <ShieldAlert size={13} strokeWidth={2} className="mt-px shrink-0" aria-hidden />
              <span>
                Blocked{provider ? '' : ` by the ${modeName(mode)} mode`}: {denials.join(', ')}
              </span>
            </p>
          )}
          <div className="mb-2 overflow-hidden rounded-md empty:hidden">
            <EditedFiles store={store} />
          </div>
          {!remote && (
            <ClaudeComposer
              store={store}
              agent={agent}
              seed={seed}
              pickers={provider && <AgentConfigPickers store={store} provider={provider} />}
            />
          )}
        </div>
      </div>
      <TurnStatus agent={agent ?? 'Claude Code'} streaming={streaming} asking={!!pending} />
    </div>
  );
}

function EmptyState({
  cwd,
  agent,
  recent,
  onOpen,
  onExample,
}: {
  cwd: string | null;
  agent: string;
  recent: ClaudeSessionMeta[];
  onOpen: (id: string) => void;
  onExample: (text: string) => void;
}) {
  if (!cwd) return <EmptyNote>Choose a folder above to start a conversation.</EmptyNote>;
  return (
    <div className="pt-[12vh]">
      <h1 className="font-display text-2xl font-semibold tracking-tight text-fg-base">
        {basename(cwd)}
      </h1>
      <p className="mt-1 truncate font-mono text-xs text-fg-muted">{cwd}</p>
      <p className="mt-6 font-display text-base text-fg-base">What should {agent} do?</p>
      <p className="mt-1 font-display text-sm leading-relaxed text-fg-muted">
        Describe it in plain words, the way you would to a colleague. It reads and edits files in
        this folder, and every file it changes shows up for review. Try one of these:
      </p>
      <ExamplePrompts onPick={onExample} roomy />
      {recent.length > 0 && (
        <div className="mt-8">
          <h2 className="font-display text-xs text-fg-muted">Pick up where you left off</h2>
          <ul className="mt-2">
            {recent.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => onOpen(s.id)}
                  className="flex w-full items-baseline gap-3 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-surface-2 -mx-2"
                >
                  <span className="min-w-0 flex-1 truncate font-display text-sm text-fg-base">
                    {sessionLabel(s)}
                  </span>
                  <span className="shrink-0 font-display text-2xs text-fg-muted">
                    {new Date(s.updatedAt).toLocaleDateString(undefined, {
                      month: 'short',
                      day: 'numeric',
                    })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function EmptyNote({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className="pt-[18vh] text-center font-display text-sm text-fg-muted">
      {children}
    </p>
  );
}
