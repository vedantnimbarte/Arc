import { useState } from 'react';
import { FileKey } from 'lucide-react';
import { useSsh } from '../../state/ssh';
import { fsPickFiles, isTauri } from '../../lib/tauri';
import { Button, ErrorNote, Input } from '../ui';
import { useDialogFocus } from '../../lib/focus';

interface ImportKeyDialogProps {
  onClose: () => void;
}

/** Import an existing on-disk OpenSSH-format private key. Arc validates the
 *  file (decrypts with the passphrase if needed), records the fingerprint,
 *  and saves the passphrase to the OS keyring. The file itself stays where
 *  it is — we never copy or modify it. */
export function ImportKeyDialog({ onClose }: ImportKeyDialogProps) {
  const dialogRef = useDialogFocus<HTMLDivElement>(onClose);
  const importKey = useSsh((s) => s.keyImport);

  const [path, setPath] = useState('');
  const [name, setName] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);

  const valid = path.trim() && name.trim();

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setErr(null);
    try {
      await importKey({
        name: name.trim(),
        path: path.trim(),
        passphrase: passphrase || undefined,
      });
      onClose();
    } catch (caught) {
      setErr(caught);
    } finally {
      setBusy(false);
    }
  };

  // The name follows the file name until the user types their own.
  const fileName = (p: string) => p.split(/[\\/]/).pop() ?? '';
  const choosePath = (next: string) => {
    if (!name || name === fileName(path)) setName(fileName(next));
    setPath(next);
  };

  const pick = async () => {
    if (!isTauri) return;
    try {
      const [file] = await fsPickFiles(null);
      if (file) choosePath(file);
    } catch (caught) {
      setErr(caught);
    }
  };

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="ssh-import-key-title"
      className="absolute inset-0 z-10 flex flex-col bg-bg-panel animate-fade-in motion-reduce:animate-none"
    >
      <div id="ssh-import-key-title" className="px-4 pb-1 pt-3 font-display text-sm font-semibold text-fg-base">
        Import a key
      </div>

      <form id="ssh-import-form" onSubmit={submit} className="flex-1 overflow-y-auto px-4 py-3">
        <div className="mb-3">
          <div className="mb-1 font-display text-xs font-medium text-fg-muted">
            Private key file
          </div>
          <div className="flex items-center gap-1.5">
            <Input
              mono
              value={path}
              onChange={(e) => choosePath(e.target.value)}
              placeholder="/home/you/.ssh/id_ed25519"
              className="flex-1"
            />
            <Button icon={FileKey} onClick={() => void pick()} disabled={!isTauri}>
              Choose…
            </Button>
          </div>
          <div className="mt-1 font-display text-xs text-fg-subtle">
            The file without <span className="font-mono">.pub</span>. Arc reads it where it is and
            never copies it.
          </div>
        </div>

        <div className="mb-3">
          <div className="mb-1 font-display text-xs font-medium text-fg-muted">Name</div>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="id_ed25519"
            className="w-full"
          />
        </div>

        <div className="mb-3">
          <div className="mb-1 font-display text-xs font-medium text-fg-muted">
            Passphrase (if the key has one)
          </div>
          <Input
            type="password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            placeholder="Leave blank if it has none"
            autoComplete="current-password"
            className="w-full"
          />
        </div>

        {err != null && <ErrorNote error={err} />}
      </form>

      <div className="flex items-center justify-end gap-2 px-3 py-2.5">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" type="submit" form="ssh-import-form" disabled={busy || !valid}>
          {busy ? 'Importing…' : 'Import key'}
        </Button>
      </div>
    </div>
  );
}
