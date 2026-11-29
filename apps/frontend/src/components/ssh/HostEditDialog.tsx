import { useState } from 'react';
import { useSsh } from '../../state/ssh';
import { Select } from '../Select';
import { Button, ErrorNote, Input } from '../ui';
import type { SshForwardSpec, SshHost } from '../../lib/tauri';
import { ForwardInput, ForwardRow } from './ForwardControls';
import { withForward } from './common';

interface HostEditDialogProps {
  /** Existing host, or null when creating a new one. */
  existing: SshHost | null;
  onClose: () => void;
}

/** Modal-in-panel for adding or editing a host. Renders as an overlay over
 *  the panel content, not as a separate window — keeps the user close to
 *  the host list. The fields a first host needs come first; the rest sit
 *  under "More options". */
export function HostEditDialog({ existing, onClose }: HostEditDialogProps) {
  const keys = useSsh((s) => s.keys);
  const hosts = useSsh((s) => s.hosts);
  const upsert = useSsh((s) => s.hostUpsert);
  const setDetail = useSsh((s) => s.openHostDetail);

  const [name, setName] = useState(existing?.name ?? '');
  const [host, setHost] = useState(existing?.host ?? '');
  const [port, setPort] = useState(String(existing?.port ?? 22));
  const [username, setUsername] = useState(existing?.username ?? '');
  // A first host with exactly one key on file almost certainly uses it.
  const [identityId, setIdentityId] = useState(
    existing ? existing.identity_id ?? '' : keys.length === 1 ? keys[0]!.id : '',
  );
  const [keepalive, setKeepalive] = useState(String(existing?.keepalive_secs ?? 30));
  const [startupCmd, setStartupCmd] = useState(existing?.startup_cmd ?? '');
  const [jumpHostId, setJumpHostId] = useState(existing?.jump_host_id ?? '');
  const [forwards, setForwards] = useState<SshForwardSpec[]>(existing?.forwards ?? []);
  const [remoteWorkspaceForwards, setRemoteWorkspaceForwards] = useState(
    existing?.remote_workspace_forwards ?? false,
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);

  const valid = host.trim() && username.trim();
  const hasExtras = !!(existing?.jump_host_id || existing?.forwards.length || existing?.startup_cmd);

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const saved = await upsert({
        id: existing?.id,
        workspace_id: existing?.workspace_id ?? null,
        // Name is optional: the address is a fine label until you pick one.
        name: name.trim() || host.trim(),
        host: host.trim(),
        port: Math.max(1, parseInt(port, 10) || 22),
        username: username.trim(),
        identity_id: identityId || null,
        keepalive_secs: Math.max(0, parseInt(keepalive, 10) || 30),
        startup_cmd: startupCmd.trim() ? startupCmd : null,
        jump_host_id: jumpHostId || null,
        forwards,
        remote_workspace_forwards: remoteWorkspaceForwards,
      });
      setDetail(saved.id);
      onClose();
    } catch (caught) {
      setErr(caught);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="absolute inset-0 z-10 flex flex-col bg-bg-panel animate-fade-in">
      <div className="px-4 pb-1 pt-3 font-display text-sm font-semibold text-fg-base">
        {existing ? 'Edit host' : 'Add a host'}
      </div>
      <form id="ssh-host-form" onSubmit={submit} className="flex-1 overflow-y-auto px-4 py-3">
        <FormRow label="Host address">
          <Input
            mono
            autoFocus
            value={host}
            onChange={(e) => setHost(e.target.value)}
            placeholder="server.example.com or 10.0.4.21"
            className="w-full"
          />
        </FormRow>
        <div className="grid grid-cols-[1fr_72px] gap-2">
          <FormRow label="User name">
            <Input
              mono
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="ubuntu"
              className="w-full"
            />
          </FormRow>
          <FormRow label="Port">
            <Input
              mono
              value={port}
              onChange={(e) => setPort(e.target.value)}
              placeholder="22"
              inputMode="numeric"
              className="w-full"
            />
          </FormRow>
        </div>
        <FormRow
          label="Sign in with"
          hint={
            keys.length === 0
              ? 'Arc signs in with a key file. You have none yet: save this host, then create or import one under Keys.'
              : undefined
          }
        >
          <Select
            value={identityId}
            onChange={setIdentityId}
            ariaLabel="Key"
            options={[
              {
                value: '',
                label: 'No key yet',
                hint: "You can save the host, but it can't connect until it has a key.",
                risky: true,
              },
              ...keys.map((k) => ({ value: k.id, label: k.name, hint: `Key file · ${k.kind}` })),
            ]}
          />
        </FormRow>
        <FormRow label="Name (optional)">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={host.trim() || 'Shown in your host list'}
            className="w-full"
          />
        </FormRow>

        <details open={hasExtras} className="mt-4">
          <summary className="cursor-pointer select-none font-display text-xs font-medium text-fg-muted hover:text-fg-base">
            More options
          </summary>
          <div className="mt-3">
            <FormRow label="Connect through another host (optional)">
              <Select
                value={jumpHostId}
                onChange={setJumpHostId}
                ariaLabel="Jump host"
                options={[
                  { value: '', label: 'Connect directly', hint: 'Connect straight to this host.' },
                  // One level only: a host that itself jumps can't be a jump host.
                  // The backend enforces the rest (cycles, hosts others jump through).
                  ...hosts
                    .filter((h) => h.id !== existing?.id && !h.jump_host_id)
                    .map((h) => ({
                      value: h.id,
                      label: h.name,
                      hint: `${h.username}@${h.host}:${h.port}`,
                    })),
                ]}
              />
            </FormRow>
            <FormRow label="Port forwards" hint="Started every time you connect.">
              {forwards.map((f, i) => (
                <ForwardRow
                  key={`${f.kind}-${f.bind_port}-${i}`}
                  spec={f}
                  onRemove={() => setForwards((list) => list.filter((_, j) => j !== i))}
                />
              ))}
              <ForwardInput onAdd={(spec) => setForwards((list) => withForward(list, spec))} />
              <label
                className="mt-1.5 flex items-center gap-1.5 font-display text-xs text-fg-muted"
                title="Off by default: a terminal tab to this host usually holds the same local ports."
              >
                <input
                  type="checkbox"
                  checked={remoteWorkspaceForwards}
                  onChange={(e) => setRemoteWorkspaceForwards(e.target.checked)}
                  className="accent-accent"
                />
                Also start them when opening a folder on this host
              </label>
            </FormRow>
            <FormRow label="Keep-alive (seconds)" hint="How often Arc checks the connection is still up.">
              <Input
                mono
                value={keepalive}
                onChange={(e) => setKeepalive(e.target.value)}
                placeholder="30"
                inputMode="numeric"
                className="w-full"
              />
            </FormRow>
            <FormRow label="Run on connect (optional)">
              <textarea
                value={startupCmd}
                onChange={(e) => setStartupCmd(e.target.value)}
                placeholder="cd /var/www && tail -f deploy.log"
                rows={2}
                spellCheck={false}
                className="w-full resize-none rounded-md bg-bg-base px-2.5 py-1.5 font-mono text-xs text-fg-base ring-1 ring-inset ring-edge-2 placeholder:text-fg-subtle focus:outline-none focus:ring-accent/50"
              />
            </FormRow>
          </div>
        </details>

        {err != null && <ErrorNote error={err} className="mt-3" />}
      </form>
      <div className="flex items-center justify-end gap-2 px-3 py-2.5">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" type="submit" form="ssh-host-form" disabled={!valid || busy}>
          {existing ? 'Save' : 'Add host'}
        </Button>
      </div>
    </div>
  );
}

function FormRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mb-3 last:mb-0">
      <div className="mb-1 font-display text-xs font-medium text-fg-muted">{label}</div>
      {children}
      {hint && <div className="mt-1 font-display text-xs leading-relaxed text-fg-subtle">{hint}</div>}
    </div>
  );
}
