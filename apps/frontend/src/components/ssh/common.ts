// Shared helpers for the SSH surfaces. Keeping them out of the components
// keeps each file focused on rendering.

import type { SshSessionState, SshStatus } from '../../state/ssh';
import type { SshAuthKind, SshConfigHost, SshForwardSpec, SshHost } from '../../lib/tauri';

export function relTime(at: number | null | undefined): string {
  if (!at) return '—';
  const diff = Date.now() - at;
  if (diff < 0) return 'now';
  const s = Math.floor(diff / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  const w = Math.floor(d / 7);
  if (w < 5) return `${w}w ago`;
  const mo = Math.floor(d / 30);
  if (mo < 12) return `${mo}mo ago`;
  const y = Math.floor(d / 365);
  return `${y}y ago`;
}

/** "00:14:32" / "1d 03:12:09" — used by the "uptime" label on the host
 *  detail view, mirroring the connecting-overlay's typographic density. */
export function uptime(connectedAt: number | null | undefined): string {
  if (!connectedAt) return '—';
  let s = Math.max(0, Math.floor((Date.now() - connectedAt) / 1000));
  const d = Math.floor(s / 86400);
  s -= d * 86400;
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  s -= m * 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  const core = `${pad(h)}:${pad(m)}:${pad(s)}`;
  return d > 0 ? `${d}d ${core}` : core;
}

/** Chunk a colon-fingerprint like "SHA256:abc123…" into four-char groups so
 *  it reads like a packet trace rather than a wall of base64. */
export function chunkFingerprint(fp: string): string {
  const trimmed = fp.replace(/^SHA256:/, '');
  return trimmed.replace(/(.{4})/g, '$1 ').trim();
}

export function statusDotClass(status: SshStatus | undefined): string {
  switch (status) {
    case 'connecting':
      return 'bg-accent animate-pulse-soft motion-reduce:animate-none';
    case 'connected':
      return 'bg-status-ok';
    case 'error':
      return 'bg-status-err';
    case 'closed':
      return 'bg-surface-3';
    case 'idle':
    default:
      return 'bg-fg-subtle';
  }
}

export function authLabel(auth: SshAuthKind): string {
  return auth === 'password' ? 'Password' : auth === 'agent' ? 'SSH agent' : 'Key file';
}

export function statusLabel(status: SshStatus | undefined): string {
  switch (status) {
    case 'connecting':
      return 'Connecting';
    case 'connected':
      return 'Connected';
    case 'error':
      return "Couldn't connect";
    case 'closed':
      return 'Disconnected';
    default:
      return 'Not connected';
  }
}

/** SSH failures in plain words, with the next step. Order matters: a changed
 *  host key also says "Refusing to connect", which must not read as a closed
 *  port. Anything not matched falls through to `friendlyError`. */
const SSH_ERRORS: [RegExp, string][] = [
  [
    /host key changed/i,
    "This server's identity has changed since you last connected. That can mean someone is intercepting the connection. Don't continue unless the server's admin confirms it was rebuilt; then remove its old line from ~/.ssh/known_hosts and try again.",
  ],
  [
    /unknown server key|host key rejected/i,
    "Arc didn't connect because the server's fingerprint wasn't trusted. Try again and check the fingerprint with the server's admin.",
  ],
  [
    /no identity configured/i,
    'This host has no key. Edit the host and choose one, or add one under Keys.',
  ],
  [
    /wrong passphrase|decrypt private key|no passphrase was provided/i,
    "Couldn't unlock the key. Its passphrase is missing or wrong: remove the key under Keys and import it again with the right one.",
  ],
  [
    /load private key|load identity|no such file/i,
    "Couldn't read the key file. It may have been moved or deleted: import it again under Keys.",
  ],
  [/password required/i, 'This host signs in with a password. Enter it to connect.'],
  [
    /password rejected/i,
    "The server didn't accept that password. Check it and the user name, then try again.",
  ],
  [
    /no ssh agent is running/i,
    'No SSH agent is running. Start it (on Windows, the OpenSSH Authentication Agent service), add your key with ssh-add, then try again.',
  ],
  [
    /agent has no keys/i,
    "Your SSH agent has no key this server accepts. Add the right one with ssh-add, or edit the host to use a key file.",
  ],
  [
    /authentication failed|publickey rejected|permission denied/i,
    "The server didn't accept this key. Check the user name, and that the key's public half is in ~/.ssh/authorized_keys on the server.",
  ],
  [
    /timed? ?out|timeout/i,
    "The server didn't answer in time. Check the address and port, and that you're on the right network or VPN.",
  ],
  [
    /refused|os error (?:111|61|10061)/i,
    'The server refused the connection. Check the port (usually 22) and that SSH is running on the server.',
  ],
  [
    /failed to lookup|could not resolve|no such host|getaddrinfo|name or service not known|os error 11001/i,
    "That host address couldn't be found. Check it for typos.",
  ],
];

/** One sentence for an SSH failure, or `undefined` to let `friendlyError`
 *  decide. Pass to `ErrorNote`'s `message`. */
export function sshErrorMessage(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  return SSH_ERRORS.find(([re]) => re.test(raw))?.[1];
}

/** The host whose password a connect error is asking for, or null when the
 *  error is about something else. A missing password names its host; a
 *  rejected one came from the jump host when the error says so. */
export function passwordNeeded(
  raw: string | null | undefined,
  host: Pick<SshHost, 'id' | 'jump_host_id'>,
): { hostId: string; rejected: boolean } | null {
  if (!raw) return null;
  const missing = /password required: (\S+)/.exec(raw);
  if (missing) return { hostId: missing[1]!, rejected: false };
  if (!/password rejected/i.test(raw)) return null;
  const viaJump = /^jump host/i.test(raw) && host.jump_host_id;
  return { hostId: viaJump ? host.jump_host_id! : host.id, rejected: true };
}

export function liveSessionFor(
  sessions: Record<string, SshSessionState>,
  hostId: string,
): SshSessionState | null {
  for (const s of Object.values(sessions)) {
    if (s.hostId === hostId && (s.status === 'connected' || s.status === 'connecting')) {
      return s;
    }
  }
  return null;
}

/** Parse `8080:localhost:80` — ssh's own `-L` / `-R` argument order: the
 *  listen port, then where connections go. A dynamic (`-D`) forward is just
 *  the listen port: `1080` or `-D 1080`. Returns an error sentence instead
 *  of throwing so a form can show it inline. The Rust side validates again;
 *  this is for the message, not the trust boundary. */
export function parseForward(
  kind: SshForwardSpec['kind'],
  text: string,
): SshForwardSpec | string {
  const okPort = (p: number) => Number.isInteger(p) && p >= 1 && p <= 65535;
  if (kind === 'dynamic') {
    const d = /^\s*(?:-D\s*)?(\d+)\s*$/.exec(text);
    if (!d) return 'Use a listen port, like 1080.';
    const bind = Number(d[1]);
    if (!okPort(bind)) return 'The listen port must be between 1 and 65535.';
    return { kind, bind_port: bind, dest_host: '', dest_port: 0 };
  }
  const m = /^\s*(\d+):(.+):(\d+)\s*$/.exec(text);
  if (!m) return 'Use listen port:host:port, like 8080:localhost:80.';
  const bind = Number(m[1]);
  const host = (m[2] ?? '').trim().replace(/^\[(.*)\]$/, '$1');
  const dest = Number(m[3]);
  if (!okPort(bind)) return 'The listen port must be between 1 and 65535.';
  if (!okPort(dest)) return 'The destination port must be between 1 and 65535.';
  if (!host || /\s/.test(host)) return 'Add a destination host, without spaces.';
  return { kind, bind_port: bind, dest_host: host, dest_port: dest };
}

/** `L 8080 → localhost:80`, for lists. */
export function formatForward(f: SshForwardSpec): string {
  if (f.kind === 'dynamic') return `D ${f.bind_port} → SOCKS5`;
  const host = f.dest_host.includes(':') ? `[${f.dest_host}]` : f.dest_host;
  return `${f.kind === 'local' ? 'L' : 'R'} ${f.bind_port} → ${host}:${f.dest_port}`;
}

/** Same forward, ignoring any live-session fields (id, state, counters). */
export function sameForward(a: SshForwardSpec, b: SshForwardSpec): boolean {
  return (
    a.kind === b.kind &&
    a.bind_port === b.bind_port &&
    (a.kind === 'dynamic' || (a.dest_host === b.dest_host && a.dest_port === b.dest_port))
  );
}

/** `list` with `spec` appended, as a bare spec, unless it's already there. */
export function withForward(list: SshForwardSpec[], spec: SshForwardSpec): SshForwardSpec[] {
  if (list.some((f) => sameForward(f, spec))) return list;
  const { kind, bind_port, dest_host, dest_port } = spec;
  return [...list, { kind, bind_port, dest_host, dest_port }];
}

/** One ~/.ssh/config entry on the import review list. */
export interface ConfigImportRow {
  entry: SshConfigHost;
  /** A saved host already has this alias as its name. */
  alreadyAdded: boolean;
}

export function planConfigImport(entries: SshConfigHost[], hosts: SshHost[]): ConfigImportRow[] {
  const names = new Set(hosts.map((h) => h.name));
  return entries.map((entry) => ({ entry, alreadyAdded: names.has(entry.alias) }));
}

/** The host input for an imported entry: a key file when it names one,
 *  otherwise the SSH agent, the way plain `ssh` would sign in. `jumpHostId`
 *  is resolved by the caller, which knows what has been saved so far. */
export function configHostInput(
  entry: SshConfigHost,
  identityId: string | null,
  jumpHostId: string | null,
) {
  return {
    name: entry.alias,
    host: entry.host_name,
    port: entry.port,
    username: entry.user ?? '',
    auth: (entry.identity_file ? 'key' : 'agent') as SshAuthKind,
    identity_id: identityId,
    jump_host_id: jumpHostId,
  };
}

/** Compare key paths the way the filesystem would on Windows. */
export function samePath(a: string, b: string): boolean {
  const norm = (p: string) => p.replaceAll('\\', '/').toLowerCase();
  return norm(a) === norm(b);
}
