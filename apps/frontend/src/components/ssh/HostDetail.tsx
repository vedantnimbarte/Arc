import { useEffect, useState } from 'react';
import { ChevronLeft, FolderOpen, Pencil, Power, SquareTerminal, Trash2 } from 'lucide-react';
import { useSsh, type SshSessionState } from '../../state/ssh';
import { cn } from '../../lib/cn';
import { friendlyError } from '../../lib/friendlyError';
import {
  authLabel,
  chunkFingerprint,
  formatForward,
  sshErrorMessage,
  statusDotClass,
  statusLabel,
  uptime,
} from './common';
import { LiveForwards } from './ForwardControls';
import type { SshHost, SshKey } from '../../lib/tauri';
import { askConfirm } from '../../state/confirm';
import { toastError } from '../../state/toast';
import { useRemoteWorkspace } from '../../state/remoteWorkspace';
import { useWorkspace } from '../../state/workspace';
import { Button } from '../ui';

interface HostDetailProps {
  host: SshHost;
  identity: SshKey | null;
  onBack: () => void;
  onEdit: (host: SshHost) => void;
}

/** Slide-over detail view inside the SSH panel. Single source of truth for
 *  a host's connection params, identity, and the Connect / Edit / Remove
 *  actions. Status pill mirrors the live session state via `useSsh`. */
export function HostDetail({ host, identity, onBack, onEdit }: HostDetailProps) {
  const liveByHost = useSsh((s) => s.liveByHost);
  const sessions = useSsh((s) => s.sessions);
  const disconnect = useSsh((s) => s.disconnect);
  const deleteHost = useSsh((s) => s.hostDelete);
  const jumpHost = useSsh((s) =>
    host.jump_host_id ? s.hosts.find((h) => h.id === host.jump_host_id) ?? null : null,
  );

  const liveId = liveByHost[host.id];
  // Password and agent hosts need no key on file.
  const canSignIn = host.auth !== 'key' || !!identity;
  const live: SshSessionState | undefined = liveId ? sessions[liveId] : undefined;

  const openSshTab = useWorkspace((s) => s.openSshTab);

  // Tick once a second so the uptime label refreshes without re-renders
  // anywhere else.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (live?.status !== 'connected') return;
    const id = window.setInterval(() => setTick((t) => t + 1), 1000);
    return () => window.clearInterval(id);
  }, [live?.status]);

  const handleConnect = () => {
    if (!canSignIn) return;
    // Defer the actual sshConnect() to SshTab (so cols/rows match the
    // mounted xterm). openSshTab creates the tab + focuses it; the SshTab
    // component then drives the connect.
    openSshTab(host);
  };

  const handleDisconnect = async () => {
    if (!liveId) return;
    const ok =
      live?.status !== 'connected' ||
      (await askConfirm({
        title: `Disconnect from ${host.name}?`,
        body: 'Anything still running in its terminal stops.',
        confirmLabel: 'Disconnect',
        destructive: true,
      }));
    if (ok) void disconnect(liveId);
  };

  const handleRemove = async () => {
    const ok = await askConfirm({
      title: `Remove ${host.name}?`,
      body: "Arc forgets this host's saved details. Nothing on the server changes.",
      confirmLabel: 'Remove host',
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteHost(host.id);
    } catch (e) {
      toastError(`Couldn't remove ${host.name}. ${friendlyError(e).message}`);
    }
  };

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div className="flex items-center justify-between px-3 py-2">
        <button
          type="button"
          onClick={onBack}
          className="flex items-center gap-1 rounded-md px-1.5 py-1 font-display text-xs text-fg-muted transition hover:bg-bg-hover hover:text-fg-base"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          All hosts
        </button>
        <div className="truncate font-display text-sm font-medium text-fg-base">{host.name}</div>
        <button
          type="button"
          onClick={() => onEdit(host)}
          className="rounded-md p-1 text-fg-muted transition hover:bg-bg-hover hover:text-fg-base"
          title="Edit host"
          aria-label="Edit host"
        >
          <Pencil className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-3">
        <div className="mb-4 flex items-center gap-2 rounded-md bg-surface-1 px-2.5 py-1.5">
          <span
            aria-hidden
            className={cn('inline-block h-2 w-2 shrink-0 rounded-full', statusDotClass(live?.status))}
          />
          {/* Only the label is live: the uptime beside it ticks every second. */}
          <span role="status" aria-live="polite" className="font-display text-xs text-fg-base">
            {statusLabel(live?.status)}
          </span>
          {live?.status === 'connected' && (
            <span className="ml-auto font-mono text-2xs text-fg-muted">
              {uptime(live.connectedAt)}
            </span>
          )}
          {live?.status === 'error' && live.error && (
            <span
              className="ml-auto truncate font-display text-xs text-status-err"
              title={live.error}
            >
              {sshErrorMessage(live.error) ?? friendlyError(live.error).message}
            </span>
          )}
        </div>

        <Field label="Address">
          <span className="break-all font-mono text-sm text-fg-base">
            {host.username}@{host.host}
            {host.port !== 22 && <span className="text-fg-muted">:{host.port}</span>}
          </span>
        </Field>

        <Field label={host.auth === 'key' ? 'Key' : 'Sign in with'}>
          {host.auth !== 'key' ? (
            <span className="font-display text-sm text-fg-base">{authLabel(host.auth)}</span>
          ) : identity ? (
            <>
              <div className="break-all font-mono text-xs text-fg-base">{identity.path}</div>
              <div className="mt-px break-all font-mono text-2xs text-fg-muted">
                {chunkFingerprint(identity.fingerprint)} · {identity.kind}
              </div>
            </>
          ) : (
            <div className="flex flex-col items-start gap-2">
              <div className="font-display text-xs text-status-warn">
                No key chosen, so Arc can't sign in to this host yet.
              </div>
              <Button size="sm" onClick={() => onEdit(host)}>
                Choose a key
              </Button>
            </div>
          )}
        </Field>

        {host.jump_host_id && (
          <Field label="Connects through">
            {jumpHost ? (
              <span className="font-display text-sm text-fg-base">
                {jumpHost.name} <span className="font-mono text-xs text-fg-muted">{jumpHost.host}</span>
              </span>
            ) : (
              <span className="font-display text-xs text-status-warn">
                A host that's since been removed. Edit this host to fix it.
              </span>
            )}
          </Field>
        )}

        {live?.status === 'connected' ? (
          <Field label="Port forwards">
            <LiveForwards sessionId={live.id} host={host} />
          </Field>
        ) : (
          host.forwards.length > 0 && (
            <Field label="Port forwards">
              {host.forwards.map((f, i) => (
                <div key={i} className="font-mono text-xs text-fg-base">
                  {formatForward(f)}
                </div>
              ))}
            </Field>
          )
        )}

        <Field label="Keep-alive">
          <span className="font-display text-sm text-fg-base">
            Every {host.keepalive_secs} seconds
          </span>
        </Field>

        {host.startup_cmd && (
          <Field label="Runs on connect">
            <pre className="whitespace-pre-wrap rounded-md bg-bg-base px-2 py-1.5 font-mono text-xs text-fg-base">
              {host.startup_cmd}
            </pre>
          </Field>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 px-3 py-2.5">
        {live?.status === 'connected' || live?.status === 'connecting' ? (
          <Button variant="danger" icon={Power} onClick={() => void handleDisconnect()}>
            Disconnect
          </Button>
        ) : (
          <Button
            variant="primary"
            icon={SquareTerminal}
            onClick={handleConnect}
            disabled={!canSignIn}
            title={canSignIn ? 'Open a terminal on this host' : 'Choose a key first'}
          >
            Open terminal
          </Button>
        )}
        <Button
          icon={FolderOpen}
          onClick={() => void useRemoteWorkspace.getState().open(host)}
          disabled={!canSignIn}
          title={canSignIn ? 'Open a folder on this host as your workspace' : 'Choose a key first'}
        >
          Open folder
        </Button>
        <span className="flex-1" />
        <Button
          variant="ghost"
          icon={Trash2}
          onClick={() => void handleRemove()}
          title="Remove host"
          aria-label="Remove host"
        />
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mb-4 last:mb-0">
      <div className="font-display text-xs text-fg-subtle">{label}</div>
      <div className="mt-1">{children}</div>
    </div>
  );
}
