import { useEffect, useRef } from 'react';
import { Activity, ArrowDownToLine, ChevronUp, X } from 'lucide-react';
import { useSsh } from '../../state/ssh';
import { cn } from '../../lib/cn';

interface SshSessionLogDrawerProps {
  sessionId: string;
  hostName: string;
  onClose: () => void;
}

/** Collapsible drawer rendered at the bottom of an SSH tab. Streams the
 *  same `SshLogEvent`s the connecting overlay consumed, but in chronological
 *  list form. Read-only — there's no input here; user keystrokes still go
 *  to the xterm above. */
export function SshSessionLogDrawer({
  sessionId,
  hostName,
  onClose,
}: SshSessionLogDrawerProps) {
  const session = useSsh((s) => s.sessions[sessionId]);
  const containerRef = useRef<HTMLDivElement>(null);

  // Stick to the bottom unless the user has scrolled up.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (nearBottom) {
      el.scrollTop = el.scrollHeight;
    }
  }, [session?.log.length]);

  return (
    <div className="flex h-[180px] flex-col bg-bg-panel animate-fade-in motion-reduce:animate-none">
      <div className="flex items-center gap-2 bg-bg-chrome px-3 py-1.5">
        <Activity className="h-3 w-3 text-accent" strokeWidth={1.6} />
        <div className="font-display text-xs text-fg-muted">Session log</div>
        <div className="text-2xs text-fg-subtle">·</div>
        <div className="truncate font-display text-xs text-fg-base">{hostName}</div>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              const el = containerRef.current;
              if (el) el.scrollTop = el.scrollHeight;
            }}
            className="rounded p-1 text-fg-muted transition hover:bg-bg-hover hover:text-fg-base"
            title="Scroll to bottom"
            aria-label="Scroll to bottom"
          >
            <ArrowDownToLine className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-fg-muted transition hover:bg-bg-hover hover:text-fg-base"
            title="Hide session log"
            aria-label="Hide session log"
          >
            <ChevronUp className="h-3 w-3" />
          </button>
        </div>
      </div>

      <div
        ref={containerRef}
        role="log"
        aria-label={`Session log for ${hostName}`}
        tabIndex={0}
        className="flex-1 overflow-y-auto px-3 py-2 font-mono text-2xs leading-relaxed focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/50"
      >
        {(!session || session.log.length === 0) && (
          <div className="font-display text-xs text-fg-subtle">Nothing logged yet.</div>
        )}
        {session?.log.map((e, i) => (
          <LogRow key={i} at={e.at} level={e.level} msg={e.msg} />
        ))}
      </div>
    </div>
  );
}

function LogRow({ at, level, msg }: { at: number; level: string; msg: string }) {
  const isError = level === 'error';
  return (
    <div className="flex items-baseline gap-3 py-px">
      <span className="shrink-0 text-fg-subtle">{tsToHms(at)}</span>
      <span
        className={cn('w-[60px] shrink-0 truncate', isError ? 'text-status-err' : 'text-fg-muted')}
      >
        {level}
      </span>
      <span className={cn('break-all', isError ? 'text-status-err' : 'text-fg-base')}>{msg}</span>
    </div>
  );
}

function tsToHms(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  const millis = String(d.getMilliseconds()).padStart(3, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${millis}`;
}

interface LogToggleProps {
  open: boolean;
  onToggle: () => void;
}

/** Tiny icon button consumed by the SshTab header to open/close the drawer. */
export function LogDrawerToggle({ open, onToggle }: LogToggleProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={cn(
        'flex items-center gap-1 rounded-md px-1.5 py-1 transition',
        open
          ? 'bg-bg-hover text-fg-base'
          : 'text-fg-muted hover:bg-bg-hover hover:text-fg-base',
      )}
      title={open ? 'Hide session log' : 'Show session log'}
      aria-pressed={open}
    >
      <Activity className="h-3 w-3" />
      <span className="font-display text-xs">Log</span>
    </button>
  );
}

interface SshSessionLogPanelProps {
  onClose: () => void;
}

/** Standalone log surface — same content as the inline drawer, opened via
 *  ⌘⇧L. Floats over the workspace like the SshPanel. Picks the most
 *  recently active SSH session automatically. */
export function SshSessionLogPanel({ onClose }: SshSessionLogPanelProps) {
  const sessions = useSsh((s) => s.sessions);
  const hosts = useSsh((s) => s.hosts);

  // Newest session first.
  const sessionList = Object.values(sessions).sort(
    (a, b) => (b.connectedAt ?? 0) - (a.connectedAt ?? 0),
  );
  const active = sessionList[0];
  const host = active ? hosts.find((h) => h.id === active.hostId) : undefined;

  return (
    <div
      className="fixed bottom-4 right-4 top-12 z-40 flex w-[420px] flex-col overflow-hidden rounded-window bg-bg-panel shadow-sheet animate-popover-in motion-reduce:animate-none"
    >
      <div className="flex items-center justify-between bg-bg-chrome px-3 py-2">
        <div className="flex items-center gap-2">
          <Activity className="h-3.5 w-3.5 text-accent" />
          <span className="font-display text-sm text-fg-base">Session log</span>
          {host && (
            <>
              <span className="text-2xs text-fg-subtle">·</span>
              <span className="font-display text-xs text-fg-muted">{host.name}</span>
            </>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          title="Close"
          aria-label="Close session log"
          className="rounded-md p-1 text-fg-muted transition hover:bg-bg-hover hover:text-fg-base"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div
        role="log"
        aria-label="Session log"
        tabIndex={0}
        className="flex-1 overflow-y-auto px-3 py-2 font-mono text-2xs leading-relaxed focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/50"
      >
        {!active && (
          <div className="px-2 py-8 text-center font-display text-sm text-fg-subtle">
            No SSH sessions yet. Connect to a host to see its log here.
          </div>
        )}
        {active?.log.map((e, i) => (
          <LogRow key={i} at={e.at} level={e.level} msg={e.msg} />
        ))}
      </div>
    </div>
  );
}
