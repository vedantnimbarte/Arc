import { useEffect, useState } from 'react';
import { Cloud, KeyRound, RotateCw, X } from 'lucide-react';
import { useRemoteWorkspace } from '../state/remoteWorkspace';
import { useSsh } from '../state/ssh';
import { remoteDisplayPath } from '../lib/remote';
import { cn } from '../lib/cn';
import { friendlyError } from '../lib/friendlyError';
import { passwordNeeded, sshErrorMessage } from './ssh/common';
import { PasswordPrompt } from './ssh/PasswordPrompt';

/**
 * Strip above the file tree while a remote workspace is mounted.
 *
 * It exists because "which machine am I editing?" must never be a guess: the
 * tree, tabs, and editor look identical either way, and saving to the wrong
 * host is not a recoverable mistake. It also carries the only two actions
 * that matter when a connection drops — retry, and get me back to local.
 */
export function RemoteWorkspaceBar() {
  const status = useRemoteWorkspace((s) => s.status);
  const host = useRemoteWorkspace((s) => s.host);
  const root = useRemoteWorkspace((s) => s.root);
  const error = useRemoteWorkspace((s) => s.error);
  const close = useRemoteWorkspace((s) => s.close);
  const reconnect = useRemoteWorkspace((s) => s.reconnect);
  const hosts = useSsh((s) => s.hosts);

  const needsPassword = status === 'error' && host ? passwordNeeded(error, host) : null;
  const passwordHost = needsPassword
    ? hosts.find((h) => h.id === needsPassword.hostId) ?? null
    : null;
  // Ask as soon as a password turns out to be needed; cancelling leaves a
  // button in the bar to ask again.
  const [promptOpen, setPromptOpen] = useState(false);
  useEffect(() => setPromptOpen(!!passwordHost), [passwordHost, error]);

  if (status === 'idle' || !host) return null;

  const failed = status === 'error';
  const errorText = error ? sshErrorMessage(error) ?? friendlyError(error).message : '';
  const announcement =
    status === 'connecting'
      ? `Connecting to ${host.name}`
      : failed
        ? `Couldn't connect to ${host.name}`
        : `Connected to ${host.name}`;

  return (
    <div
      className={cn(
        'flex shrink-0 items-center gap-1.5 bg-bg-chrome px-2.5 py-1.5',
      )}
    >
      <span role="status" aria-live="polite" className="sr-only">
        {announcement}
      </span>
      {promptOpen && passwordHost && needsPassword && (
        <PasswordPrompt
          host={passwordHost}
          rejected={needsPassword.rejected}
          onDone={() => {
            setPromptOpen(false);
            void reconnect();
          }}
          onCancel={() => setPromptOpen(false)}
        />
      )}
      <Cloud
        aria-hidden
        size={11}
        strokeWidth={2.1}
        className={cn(
          'shrink-0',
          failed ? 'text-status-err' : 'text-accent',
          status === 'connecting' && 'animate-pulse-soft motion-reduce:animate-none',
        )}
      />
      <div className="min-w-0 flex-1">
        <div className="truncate font-display text-2xs font-medium tracking-tight text-fg-base">
          {host.name}
          <span className="ml-1 font-normal text-fg-subtle">
            {status === 'connecting' ? 'Connecting…' : failed ? 'Disconnected' : 'Remote'}
          </span>
        </div>
        {failed ? (
          <div className="truncate font-display text-2xs text-status-err" title={error ?? ''}>
            {errorText}
          </div>
        ) : (
          <div className="truncate font-mono text-2xs text-fg-subtle" title={root ?? ''}>
            {root ? remoteDisplayPath(root) : ''}
          </div>
        )}
      </div>
      {passwordHost && !promptOpen && (
        <button
          type="button"
          onClick={() => setPromptOpen(true)}
          title="Enter password"
          aria-label={`Enter the password for ${passwordHost.name}`}
          className="shrink-0 rounded p-1 text-fg-subtle transition-colors hover:bg-surface-2 hover:text-fg-base"
        >
          <KeyRound size={11} strokeWidth={2.1} aria-hidden />
        </button>
      )}
      <button
        type="button"
        onClick={() => void reconnect()}
        disabled={status === 'connecting'}
        title="Reconnect"
        aria-label="Reconnect to remote host"
        className="shrink-0 rounded p-1 text-fg-subtle transition-colors hover:bg-surface-2 hover:text-fg-base disabled:opacity-40"
      >
        <RotateCw size={11} strokeWidth={2.1} aria-hidden />
      </button>
      <button
        type="button"
        onClick={() => void close()}
        title="Close remote workspace"
        aria-label="Close remote workspace"
        className="shrink-0 rounded p-1 text-fg-subtle transition-colors hover:bg-surface-2 hover:text-fg-base"
      >
        <X size={11} strokeWidth={2.2} aria-hidden />
      </button>
    </div>
  );
}
