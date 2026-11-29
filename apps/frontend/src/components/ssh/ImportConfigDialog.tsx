import { useEffect, useState } from 'react';
import { FileText } from 'lucide-react';
import { useSsh } from '../../state/ssh';
import { sshConfigRead, type SshHost } from '../../lib/tauri';
import { Button, EmptyState, ErrorNote } from '../ui';
import { configHostInput, planConfigImport, samePath, type ConfigImportRow } from './common';
import { useDialogFocus } from '../../lib/focus';

/** "Import from SSH config": reads ~/.ssh/config, lists its hosts with the
 *  new ones ticked, and adds the ticked ones. Overlays the panel like the
 *  other SSH dialogs. */
export function ImportConfigDialog({ onClose }: { onClose: () => void }) {
  const hosts = useSsh((s) => s.hosts);
  const keys = useSsh((s) => s.keys);
  const upsert = useSsh((s) => s.hostUpsert);
  const keyImport = useSsh((s) => s.keyImport);
  const dialogRef = useDialogFocus<HTMLDivElement>(onClose);

  const [rows, setRows] = useState<ConfigImportRow[] | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  // Hosts that were added but need a follow-up, shown before closing.
  const [notes, setNotes] = useState<string[] | null>(null);

  useEffect(() => {
    sshConfigRead()
      .then((entries) => {
        const plan = planConfigImport(entries, useSsh.getState().hosts);
        setRows(plan);
        setChecked(new Set(plan.filter((r) => !r.alreadyAdded).map((r) => r.entry.alias)));
      })
      .catch((e) => {
        setErr(e);
        setRows([]);
      });
  }, []);

  const toggle = (alias: string) =>
    setChecked((cur) => {
      const next = new Set(cur);
      if (next.has(alias)) next.delete(alias);
      else next.add(alias);
      return next;
    });

  const add = async () => {
    if (!rows || busy) return;
    setBusy(true);
    setErr(null);
    const out: string[] = [];
    const saved = new Map<string, SshHost>(hosts.map((h) => [h.name, h]));
    const keyList = [...keys];
    // Hosts without a jump first, so a jump host exists before what goes
    // through it.
    const picked = rows
      .filter((r) => checked.has(r.entry.alias))
      .map((r) => r.entry)
      .sort((a, b) => Number(!!a.proxy_jump) - Number(!!b.proxy_jump));
    for (const entry of picked) {
      try {
        let identityId: string | null = null;
        if (entry.identity_file) {
          const path = entry.identity_file;
          let key = keyList.find((k) => samePath(k.path, path));
          if (!key) {
            try {
              key = await keyImport({ name: path.split(/[\\/]/).pop() || entry.alias, path });
              keyList.push(key);
            } catch {
              out.push(
                `${entry.alias}: added without its key. Import ${path} under Keys (it may need its passphrase), then edit the host.`,
              );
            }
          }
          identityId = key?.id ?? null;
        }
        const jumpName = entry.proxy_jump;
        const jump = jumpName
          ? saved.get(jumpName) ?? [...saved.values()].find((h) => h.host === jumpName)
          : undefined;
        if (jumpName && (!jump || jump.jump_host_id)) {
          out.push(`${entry.alias}: added without its jump host ${jumpName}. Edit the host to set one.`);
        }
        const host = await upsert(
          configHostInput(entry, identityId, jump && !jump.jump_host_id ? jump.id : null),
        );
        saved.set(host.name, host);
      } catch (e) {
        out.push(`${entry.alias}: couldn't be added. ${String(e)}`);
      }
    }
    setBusy(false);
    if (out.length === 0) onClose();
    else setNotes(out);
  };

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="ssh-import-config-title"
      className="absolute inset-0 z-10 flex flex-col bg-bg-panel animate-fade-in motion-reduce:animate-none"
    >
      <div
        id="ssh-import-config-title"
        className="px-4 pb-1 pt-3 font-display text-sm font-semibold text-fg-base"
      >
        Import from SSH config
      </div>
      <div className="flex-1 overflow-y-auto px-4 py-3" aria-busy={rows === null || busy}>
        {err != null && <ErrorNote error={err} className="mb-3" />}
        {notes ? (
          <div role="status" aria-live="polite">
            <div className="mb-2 font-display text-sm text-fg-base">Added. A few need a look:</div>
            <ul className="flex flex-col gap-1.5">
              {notes.map((n) => (
                <li key={n} className="font-display text-xs leading-relaxed text-fg-muted">
                  {n}
                </li>
              ))}
            </ul>
          </div>
        ) : rows === null ? (
          <div className="py-10 text-center font-display text-sm text-fg-subtle">Reading ~/.ssh/config…</div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={FileText}
            title="No hosts found"
            body={
              <>
                Arc looked for <span className="font-mono text-xs">Host</span> entries in{' '}
                <span className="font-mono text-xs">~/.ssh/config</span> and found none it can import.
              </>
            }
            className="h-auto px-2 py-10"
          />
        ) : (
          <ul aria-label="Hosts in your SSH config" className="flex flex-col gap-px">
            {rows.map(({ entry, alreadyAdded }) => (
              <li key={entry.alias}>
                <label className="flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-2 hover:bg-bg-hover">
                  <input
                    type="checkbox"
                    checked={checked.has(entry.alias)}
                    onChange={() => toggle(entry.alias)}
                    className="mt-0.5 accent-accent"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate font-display text-sm text-fg-base">{entry.alias}</span>
                      {alreadyAdded && (
                        <span className="shrink-0 font-display text-2xs text-fg-subtle">Already added</span>
                      )}
                    </span>
                    <span className="block truncate font-mono text-xs text-fg-muted">
                      {entry.user ? `${entry.user}@` : ''}
                      {entry.host_name}
                      {entry.port !== 22 && `:${entry.port}`}
                    </span>
                    <span className="block truncate font-display text-2xs text-fg-subtle">
                      {entry.identity_file ? `Key file ${entry.identity_file}` : 'SSH agent'}
                      {entry.proxy_jump && ` · through ${entry.proxy_jump}`}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex items-center justify-end gap-2 px-3 py-2.5">
        {notes ? (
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
              onClick={() => void add()}
              disabled={busy || checked.size === 0}
            >
              {checked.size > 1 ? `Add ${checked.size} hosts` : 'Add host'}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
