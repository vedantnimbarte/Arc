import { useId, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { sshHostPasswordSet, type SshHost } from '../../lib/tauri';
import { Button, ErrorNote, Input } from '../ui';
import { useDialogFocus } from '../../lib/focus';

interface PasswordPromptProps {
  /** The host the password is for: the target, or its jump host. */
  host: SshHost;
  /** The last try was refused, as opposed to no password being on hand. */
  rejected: boolean;
  /** The password is with the backend; connect again. */
  onDone: () => void;
  onCancel: () => void;
}

/** Asks for a password host's password when Arc has none for it. "Remember"
 *  keeps it in the OS keychain; otherwise Arc holds it in memory until it
 *  quits. It is never written to Arc's own storage. */
export function PasswordPrompt({ host, rejected, onDone, onCancel }: PasswordPromptProps) {
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const ref = useDialogFocus<HTMLFormElement>(onCancel);
  const id = useId();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setErr(null);
    try {
      await sshHostPasswordSet(host.id, password, remember);
      onDone();
    } catch (caught) {
      setErr(caught);
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center bg-scrim-2"
      onClick={onCancel}
    >
      <form
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="material-sheet mt-[12vh] w-[400px] max-w-[94vw] animate-sheet-in rounded-window p-5 shadow-sheet ring-1 ring-edge-2 motion-reduce:animate-none"
      >
        <span
          aria-hidden
          className="mb-4 flex h-10 w-10 items-center justify-center rounded-full bg-surface-2 text-accent"
        >
          <KeyRound size={18} strokeWidth={1.9} />
        </span>
        <h2 id={`${id}-title`} className="font-display text-base font-semibold text-fg-base">
          Sign in to {host.name}
        </h2>
        <p className="mt-1 font-mono text-xs text-fg-muted">
          {host.username}@{host.host}
          {host.port !== 22 && `:${host.port}`}
        </p>

        {rejected && (
          <ErrorNote
            error="password rejected"
            message="The server didn't accept that password. Try again."
            className="mt-3"
          />
        )}

        <label htmlFor={`${id}-pw`} className="mt-4 mb-1 block font-display text-xs font-medium text-fg-muted">
          Password
        </label>
        <Input
          id={`${id}-pw`}
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full"
        />
        <label className="mt-2.5 flex items-center gap-1.5 font-display text-xs text-fg-muted">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
            className="accent-accent"
          />
          Remember in system keychain
        </label>

        {err != null && <ErrorNote error={err} className="mt-3" />}

        <div className="mt-5 flex items-center justify-end gap-2">
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={!password || busy}>
            Connect
          </Button>
        </div>
      </form>
    </div>
  );
}
