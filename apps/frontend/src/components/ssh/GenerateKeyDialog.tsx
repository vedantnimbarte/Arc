import { useState } from 'react';
import { Check, Copy, Eye, EyeOff } from 'lucide-react';
import { useSsh } from '../../state/ssh';
import { cn } from '../../lib/cn';
import { toastError } from '../../state/toast';
import { Button, ErrorNote, Input } from '../ui';
import { useDialogFocus } from '../../lib/focus';

interface GenerateKeyDialogProps {
  onClose: () => void;
}

/** Generate-keypair flow. Two phases:
 *    1. form (type, name, optional passphrase)
 *    2. result (public-key text + Copy button + Done)
 *  Stays inside the panel rather than spawning a new window — the
 *  generated key is short-lived state we don't want to dismount. */
export function GenerateKeyDialog({ onClose }: GenerateKeyDialogProps) {
  const dialogRef = useDialogFocus<HTMLDivElement>(onClose);
  const generate = useSsh((s) => s.keyGenerate);

  const [algorithm, setAlgorithm] = useState<'ed25519' | 'rsa'>('ed25519');
  const [name, setName] = useState(`id_ed25519_arc-${stamp()}`);
  const [passphrase, setPassphrase] = useState('');
  const [showPp, setShowPp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [done, setDone] = useState<{ public: string; fingerprint: string; name: string } | null>(
    null,
  );
  const [copied, setCopied] = useState(false);

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const k = await generate({
        name: name.trim(),
        algorithm,
        passphrase: passphrase || undefined,
      });
      setDone({ public: k.public_openssh, fingerprint: k.fingerprint, name: k.name });
    } catch (caught) {
      setErr(caught);
    } finally {
      setBusy(false);
    }
  };

  const copyPub = async () => {
    if (!done) return;
    try {
      await navigator.clipboard.writeText(done.public);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      toastError("Couldn't copy. Select the key text and copy it by hand.");
    }
  };

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="ssh-generate-title"
      className="absolute inset-0 z-10 flex flex-col bg-bg-panel animate-fade-in motion-reduce:animate-none"
    >
      <div id="ssh-generate-title" className="px-4 pb-1 pt-3 font-display text-sm font-semibold text-fg-base">
        {done ? 'Key created' : 'Create a key'}
      </div>

      {done ? (
        <div className="flex-1 overflow-y-auto px-4 py-3">
          <div className="font-display text-sm text-fg-muted">
            Saved as <span className="font-mono text-xs text-fg-base">~/.ssh/{done.name}</span>
          </div>
          <div className="mt-1 break-all font-mono text-2xs text-fg-subtle">{done.fingerprint}</div>

          <div className="mt-5 font-display text-sm font-medium text-fg-base">
            Next, add it to the server
          </div>
          <div className="mt-1 font-display text-xs leading-relaxed text-fg-muted">
            Paste this public key as a new line in{' '}
            <span className="font-mono">~/.ssh/authorized_keys</span> on the server. It's safe to
            share; the private half never leaves this machine.
          </div>
          <pre className="mt-2 max-h-[160px] select-all overflow-auto whitespace-pre-wrap break-all rounded-md bg-bg-base px-3 py-2 font-mono text-2xs leading-snug text-fg-base">
            {done.public}
          </pre>
          <Button size="sm" icon={copied ? Check : Copy} onClick={copyPub} className="mt-2">
            {copied ? 'Copied' : 'Copy public key'}
          </Button>
        </div>
      ) : (
        <form id="ssh-generate-form" onSubmit={submit} className="flex-1 overflow-y-auto px-4 py-3">
          <div className="mb-3">
            <div className="mb-1 font-display text-xs font-medium text-fg-muted">Type</div>
            <div className="inline-flex items-center gap-px rounded-md bg-bg-base p-0.5">
              <TypeChip
                active={algorithm === 'ed25519'}
                onClick={() => {
                  setAlgorithm('ed25519');
                  setName(`id_ed25519_arc-${stamp()}`);
                }}
              >
                Ed25519 (recommended)
              </TypeChip>
              <TypeChip
                active={algorithm === 'rsa'}
                onClick={() => {
                  setAlgorithm('rsa');
                  setName(`id_rsa_arc-${stamp()}`);
                }}
              >
                RSA
              </TypeChip>
            </div>
            {algorithm === 'rsa' && (
              <div className="mt-1 font-display text-xs text-fg-subtle">
                Only for older servers that don't accept Ed25519.
              </div>
            )}
          </div>

          <div className="mb-3">
            <div className="mb-1 font-display text-xs font-medium text-fg-muted">File name</div>
            <Input
              mono
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full"
            />
            <div className="mt-1 font-display text-xs text-fg-subtle">
              Saved as <span className="font-mono">~/.ssh/{name}</span> and{' '}
              <span className="font-mono">{name}.pub</span>
            </div>
          </div>

          <div className="mb-3">
            <div className="mb-1 font-display text-xs font-medium text-fg-muted">
              Passphrase (optional)
            </div>
            <div className="relative">
              <Input
                type={showPp ? 'text' : 'password'}
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Leave blank for none"
                autoComplete="new-password"
                className="w-full pr-8"
              />
              <button
                type="button"
                onClick={() => setShowPp((v) => !v)}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-fg-muted hover:text-fg-base"
                aria-label={showPp ? 'Hide passphrase' : 'Show passphrase'}
                title={showPp ? 'Hide passphrase' : 'Show passphrase'}
              >
                {showPp ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
            <div className="mt-1 font-display text-xs text-fg-subtle">
              Arc keeps it in your system keychain, so you won't be asked for it again.
            </div>
          </div>

          {err != null && <ErrorNote error={err} />}
        </form>
      )}

      <div className="flex items-center justify-end gap-2 px-3 py-2.5">
        {done ? (
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="ssh-generate-form"
              disabled={busy || !name.trim()}
            >
              {busy ? 'Creating…' : 'Create key'}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

function TypeChip({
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
        'rounded-[5px] px-2.5 py-1 font-display text-xs transition',
        active ? 'bg-bg-hover text-fg-base' : 'text-fg-muted hover:text-fg-base',
      )}
    >
      {children}
    </button>
  );
}

function stamp(): string {
  const d = new Date();
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
}
function pad(n: number): string {
  return String(n).padStart(2, '0');
}
