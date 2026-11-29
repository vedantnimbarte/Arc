import { useEffect, useMemo, useState } from 'react';
import {
  ChevronRight,
  Key,
  Plus,
  Search as SearchIcon,
  Server,
  Sparkles,
  ArrowDownToLine,
  Radio,
  SendHorizontal,
  FolderOpen,
  FileInput,
  X,
} from 'lucide-react';
import { useSsh } from '../../state/ssh';
import { cn } from '../../lib/cn';
import { chunkFingerprint, relTime, statusDotClass } from './common';
import { HostDetail } from './HostDetail';
import { GenerateKeyDialog } from './GenerateKeyDialog';
import { ImportKeyDialog } from './ImportKeyDialog';
import { HostEditDialog } from './HostEditDialog';
import { ImportConfigDialog } from './ImportConfigDialog';
import type { SshHost, SshKey } from '../../lib/tauri';
import { askConfirm } from '../../state/confirm';
import { toastError } from '../../state/toast';
import { friendlyError } from '../../lib/friendlyError';
import { useRemoteWorkspace } from '../../state/remoteWorkspace';
import { PanelTitle } from '../PanelTitle';
import { Button, EmptyState } from '../ui';

/** SSH view — rendered inside the left sidebar's SSH tab (the activity rail
 *  owns view switching). `onClose` lets the host collapse the panel back to
 *  the Explorer; the material surface + border are owned by the outer aside. */
export function SshPanel({ onClose }: { onClose?: () => void }) {
  const hosts = useSsh((s) => s.hosts);
  const keys = useSsh((s) => s.keys);
  const sessions = useSsh((s) => s.sessions);
  const tab = useSsh((s) => s.panelTab);
  const setTab = useSsh((s) => s.setPanelTab);
  const detailHostId = useSsh((s) => s.detailHostId);
  const openDetail = useSsh((s) => s.openHostDetail);
  const hydrate = useSsh((s) => s.hydrate);
  const hydrated = useSsh((s) => s.hydrated);
  const setPanelOpen = useSsh((s) => s.setPanelOpen);
  const handleClose = onClose ?? (() => setPanelOpen(false));

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  const [query, setQuery] = useState('');
  const [hostEditOpen, setHostEditOpen] = useState(false);
  const [editingHost, setEditingHost] = useState<SshHost | null>(null);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importConfigOpen, setImportConfigOpen] = useState(false);

  const filteredHosts = useMemo(() => {
    if (!query) return hosts;
    const q = query.toLowerCase();
    return hosts.filter(
      (h) =>
        h.name.toLowerCase().includes(q) ||
        h.host.toLowerCase().includes(q) ||
        h.username.toLowerCase().includes(q),
    );
  }, [hosts, query]);

  const filteredKeys = useMemo(() => {
    if (!query) return keys;
    const q = query.toLowerCase();
    return keys.filter(
      (k) =>
        k.name.toLowerCase().includes(q) ||
        k.fingerprint.toLowerCase().includes(q),
    );
  }, [keys, query]);

  const keyById = useMemo(() => {
    const m = new Map<string, SshKey>();
    for (const k of keys) m.set(k.id, k);
    return m;
  }, [keys]);

  const liveByHost = useSsh((s) => s.liveByHost);

  const addHost = () => {
    setEditingHost(null);
    setHostEditOpen(true);
  };
  const listCount = tab === 'hosts' ? hosts.length : keys.length;

  const detail = detailHostId
    ? hosts.find((h) => h.id === detailHostId) ?? null
    : null;

  return (
    <div role="region" aria-label="SSH" className="flex h-full flex-col overflow-hidden">
      <SectionHeader
        tab={tab}
        onTabChange={setTab}
        onClose={handleClose}
        onPrimary={() => (tab === 'hosts' ? addHost() : setGenerateOpen(true))}
        onSecondary={() => (tab === 'keys' ? setImportOpen(true) : setImportConfigOpen(true))}
      />

      {detail ? (
        <HostDetail
          host={detail}
          identity={detail.identity_id ? keyById.get(detail.identity_id) ?? null : null}
          onBack={() => openDetail(null)}
          onEdit={(h) => {
            setEditingHost(h);
            setHostEditOpen(true);
          }}
        />
      ) : (
        <>
          {hydrated && listCount > 0 && (
            <div className="px-4 py-3">
              <div className="flex items-center gap-2.5 rounded-md bg-bg-base px-3 py-1.5">
                <SearchIcon size={13} className="shrink-0 text-fg-subtle" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={tab === 'hosts' ? 'Search hosts' : 'Search keys'}
                  aria-label={tab === 'hosts' ? 'Search hosts' : 'Search keys'}
                  className="flex-1 bg-transparent font-display text-sm text-fg-base placeholder:text-fg-subtle focus:outline-none"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    aria-label="Clear search"
                    className="text-fg-subtle transition-colors hover:text-fg-muted"
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="flex-1 overflow-y-auto px-2 pb-4">
            {tab === 'hosts' ? (
              <HostList
                hosts={filteredHosts}
                keyById={keyById}
                sessions={sessions}
                liveByHost={liveByHost}
                hydrated={hydrated}
                filtered={!!query}
                onOpen={(id) => openDetail(id)}
                onAdd={addHost}
                onImport={() => setImportConfigOpen(true)}
              />
            ) : (
              <KeyList
                keys={filteredKeys}
                hosts={hosts}
                hydrated={hydrated}
                filtered={!!query}
                onGenerate={() => setGenerateOpen(true)}
                onImport={() => setImportOpen(true)}
              />
            )}
          </div>

          <BroadcastBar />
        </>
      )}

      {hostEditOpen && (
        <HostEditDialog
          existing={editingHost}
          onClose={() => {
            setHostEditOpen(false);
            setEditingHost(null);
          }}
        />
      )}
      {generateOpen && <GenerateKeyDialog onClose={() => setGenerateOpen(false)} />}
      {importOpen && <ImportKeyDialog onClose={() => setImportOpen(false)} />}
      {importConfigOpen && <ImportConfigDialog onClose={() => setImportConfigOpen(false)} />}
    </div>
  );
}

// ─── Section header ───────────────────────────────────────────────────────────

interface SectionHeaderProps {
  tab: 'hosts' | 'keys';
  onTabChange: (t: 'hosts' | 'keys') => void;
  onClose: () => void;
  onPrimary: () => void;
  onSecondary: () => void;
}

function SectionHeader({
  tab,
  onTabChange,
  onClose,
  onPrimary,
  onSecondary,
}: SectionHeaderProps) {
  return (
    <div className="flex flex-col">
      {/* Title row */}
      <div className="flex h-11 items-center justify-between px-4">
        <PanelTitle view="ssh" />
        <div className="flex items-center gap-0.5">
          <IconButton
            onClick={onSecondary}
            title={tab === 'hosts' ? 'Import from SSH config' : 'Import a key'}
          >
            {tab === 'hosts' ? <FileInput size={13} /> : <ArrowDownToLine size={13} />}
          </IconButton>
          <IconButton
            onClick={onPrimary}
            title={tab === 'hosts' ? 'Add a host' : 'Create a key'}
          >
            {tab === 'hosts' ? <Plus size={13} /> : <Sparkles size={13} />}
          </IconButton>
          <IconButton onClick={onClose} title="Close">
            <X size={13} />
          </IconButton>
        </div>
      </div>

      {/* Tab strip with underline active indicator */}
      <div className="flex px-4">
        <TabPill active={tab === 'hosts'} onClick={() => onTabChange('hosts')}>
          Hosts
        </TabPill>
        <TabPill active={tab === 'keys'} onClick={() => onTabChange('keys')}>
          Keys
        </TabPill>
      </div>
    </div>
  );
}

function IconButton({
  children,
  onClick,
  title,
}: {
  children: React.ReactNode;
  onClick: () => void;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className="flex h-6 w-6 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-bg-hover hover:text-fg-base"
    >
      {children}
    </button>
  );
}

function TabPill({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'relative mr-5 pb-2 pt-1.5 font-display text-xs font-medium transition-colors',
        active ? 'text-fg-base' : 'text-fg-subtle hover:text-fg-muted',
      )}
    >
      {children}
      {active && (
        <span
          aria-hidden
          className="absolute bottom-0 left-0 right-0 h-px rounded-full bg-accent"
        />
      )}
    </button>
  );
}

// ─── Host list ────────────────────────────────────────────────────────────────

interface HostListProps {
  hosts: SshHost[];
  keyById: Map<string, SshKey>;
  sessions: Record<string, { hostId: string; status: string }>;
  liveByHost: Record<string, string>;
  hydrated: boolean;
  filtered: boolean;
  onOpen: (id: string) => void;
  onAdd: () => void;
  onImport: () => void;
}

function HostList({
  hosts,
  keyById,
  sessions,
  liveByHost,
  hydrated,
  filtered,
  onOpen,
  onAdd,
  onImport,
}: HostListProps) {
  if (!hydrated) return <Loading />;
  if (hosts.length === 0) {
    if (filtered) return <NoMatches />;
    return (
      <EmptyState
        icon={Server}
        title="No hosts yet"
        body="Open folders and terminals on another machine. Save its address once, then connect in one click."
        className="h-auto px-4 py-12"
      >
        <Button variant="primary" icon={Plus} onClick={onAdd}>
          Add a host
        </Button>
        <Button icon={FileInput} onClick={onImport}>
          Import from SSH config
        </Button>
      </EmptyState>
    );
  }
  return (
    <ul className="flex flex-col gap-px pt-1">
      {hosts.map((h) => {
        const liveId = liveByHost[h.id];
        const liveStatus = liveId ? sessions[liveId]?.status : undefined;
        const identity = h.identity_id ? keyById.get(h.identity_id) : null;
        return (
          <li key={h.id}>
            <div className="group relative flex items-center rounded-squircle transition-colors hover:bg-bg-hover">
            <button
              type="button"
              onClick={() => onOpen(h.id)}
              className="flex w-full items-center gap-3 rounded-squircle px-3 py-3 text-left"
            >
              <span
                className={cn(
                  'mt-0.5 inline-block h-2 w-2 shrink-0 rounded-full',
                  statusDotClass(liveStatus as never),
                )}
                aria-hidden
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-display text-base text-fg-base">
                    {h.name}
                  </span>
                  {liveStatus === 'connected' && (
                    <span className="shrink-0 font-display text-2xs text-status-ok">Connected</span>
                  )}
                  {liveStatus === 'connecting' && (
                    <span className="shrink-0 font-display text-2xs text-accent">Connecting</span>
                  )}
                </div>
                <div className="mt-1 truncate font-mono text-xs text-fg-muted">
                  {h.username}@{h.host}:{h.port}
                </div>
                <div className="mt-0.5 font-display text-2xs text-fg-subtle">
                  {identity || h.auth !== 'key' ? (
                    h.last_used_at ? `Used ${relTime(h.last_used_at)}` : 'Never used'
                  ) : (
                    <span className="text-status-warn">No key chosen</span>
                  )}
                </div>
              </div>
              <ChevronRight
                size={13}
                className="shrink-0 text-fg-subtle opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100"
              />
            </button>
            {/* Mount this host's filesystem as the workspace root. Distinct
                from opening a shell on it — that is the row itself. */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void useRemoteWorkspace.getState().open(h);
              }}
              title="Open a folder on this host"
              aria-label={`Open ${h.name} as a remote workspace`}
              className="absolute right-8 rounded p-1.5 text-fg-subtle opacity-0 transition hover:bg-surface-2 hover:text-fg-base focus-visible:opacity-100 group-hover:opacity-100"
            >
              <FolderOpen size={13} strokeWidth={2} />
            </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

// ─── Key list ─────────────────────────────────────────────────────────────────

interface KeyListProps {
  keys: SshKey[];
  hosts: SshHost[];
  hydrated: boolean;
  filtered: boolean;
  onGenerate: () => void;
  onImport: () => void;
}

function KeyList({ keys, hosts, hydrated, filtered, onGenerate, onImport }: KeyListProps) {
  const deleteKey = useSsh((s) => s.keyDelete);

  const useCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const h of hosts) {
      if (h.identity_id) m.set(h.identity_id, (m.get(h.identity_id) ?? 0) + 1);
    }
    return m;
  }, [hosts]);

  const remove = async (k: SshKey, uses: number) => {
    const ok = await askConfirm({
      title: `Remove ${k.name} from Arc?`,
      body:
        uses > 0
          ? `${uses} host${uses === 1 ? ' uses' : 's use'} this key and won't connect until you choose another. The key file stays on disk.`
          : 'The key file stays on disk.',
      confirmLabel: 'Remove key',
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteKey(k.id, false);
    } catch (e) {
      toastError(`Couldn't remove ${k.name}. ${friendlyError(e).message}`);
    }
  };

  if (!hydrated) return <Loading />;
  if (keys.length === 0) {
    if (filtered) return <NoMatches />;
    return (
      <EmptyState
        icon={Key}
        title="No keys yet"
        body={
          <>
            A key lets Arc sign in to your hosts. Create a new one, or import one you already use
            from <span className="font-mono text-xs">~/.ssh</span>.
          </>
        }
        className="h-auto px-4 py-12"
      >
        <Button variant="primary" onClick={onGenerate}>
          Create a key
        </Button>
        <Button onClick={onImport}>Import a key</Button>
      </EmptyState>
    );
  }
  return (
    <ul className="flex flex-col gap-2 pt-1">
      {keys.map((k) => {
        const uses = useCounts.get(k.id) ?? 0;
        return (
          <li key={k.id} className="rounded-md bg-surface-1 px-4 py-3">
            <div className="flex items-start justify-between gap-2">
              <span className="font-mono text-sm leading-tight text-fg-base">
                {k.name}
              </span>
              <span className="mt-px shrink-0 font-display text-2xs text-fg-subtle">{k.kind}</span>
            </div>
            <div
              title={k.fingerprint}
              className="mt-2 break-all font-mono text-2xs leading-relaxed text-fg-muted"
            >
              {chunkFingerprint(k.fingerprint)}
            </div>
            <div className="mt-2.5 flex items-center justify-between">
              <span className="font-display text-2xs text-fg-subtle">
                {uses === 0 ? 'Not used by any host' : `Used by ${uses} host${uses === 1 ? '' : 's'}`}
                {k.has_passphrase ? ' · Has a passphrase' : ''}
              </span>
              <button
                type="button"
                onClick={() => void remove(k, uses)}
                aria-label={`Remove ${k.name}`}
                className="rounded px-1.5 py-px font-display text-2xs text-fg-subtle transition-colors hover:bg-bg-hover hover:text-status-err"
              >
                Remove
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

// ─── Broadcast bar ──────────────────────────────────────────────────────────
//
// Fan-out command entry: sends one line to every connected SSH session at
// once. Only rendered when at least one session is live.

function BroadcastBar() {
  const sessions = useSsh((s) => s.sessions);
  const broadcast = useSsh((s) => s.broadcast);
  const [cmd, setCmd] = useState('');

  const liveCount = useMemo(
    () => Object.values(sessions).filter((s) => s.status === 'connected').length,
    [sessions],
  );
  if (liveCount === 0) return null;

  const send = () => {
    const text = cmd.trim();
    if (!text) return;
    void broadcast(`${text}\r`);
    setCmd('');
  };

  return (
    <div className="animate-view-in motion-reduce:animate-none bg-bg-chrome px-3 py-2.5">
      <div className="mb-1.5 flex items-center gap-1.5">
        <Radio size={11} aria-hidden className="animate-pulse-soft motion-reduce:animate-none text-accent" />
        <span className="font-display text-xs text-fg-muted">
          Run in all {liveCount} connected session{liveCount !== 1 ? 's' : ''}
        </span>
      </div>
      <div className="flex items-center gap-2 rounded-md bg-bg-base px-2.5 py-1.5">
        <input
          value={cmd}
          onChange={(e) => setCmd(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              send();
            }
          }}
          placeholder="Command"
          aria-label="Command to run in every connected session"
          className="flex-1 bg-transparent font-mono text-sm text-fg-base placeholder:text-fg-subtle focus:outline-none"
          spellCheck={false}
          autoComplete="off"
        />
        <button
          type="button"
          onClick={send}
          disabled={!cmd.trim()}
          title="Send to all connected sessions"
          aria-label="Send to all connected sessions"
          className="flex h-6 items-center gap-1 rounded-md px-2 font-display text-xs font-medium text-fg-base transition-colors hover:bg-bg-hover disabled:opacity-40"
        >
          <SendHorizontal size={11} />
          Send
        </button>
      </div>
    </div>
  );
}

function Loading() {
  return <div className="py-10 text-center font-display text-sm text-fg-subtle">Loading…</div>;
}

function NoMatches() {
  return <div className="py-10 text-center font-display text-sm text-fg-subtle">Nothing matches.</div>;
}
