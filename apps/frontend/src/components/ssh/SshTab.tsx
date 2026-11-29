import { registerTerminal } from '../../lib/terminalRegistry';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import {
  isTauri,
  onSshExit,
  sshResize,
  sshWrite,
} from '../../lib/tauri';
import { useSettings } from '../../state/settings';
import { useSsh } from '../../state/ssh';
import { useWorkspace } from '../../state/workspace';
import { CODE_FONT_STACK, XTERM_THEME } from '../../themes';
import { askConfirm } from '../../state/confirm';
import { cn } from '../../lib/cn';
import { Button, EmptyState } from '../ui';
import { passwordNeeded, statusDotClass } from './common';
import { PasswordPrompt } from './PasswordPrompt';
import { SshConnectingOverlay } from './SshConnectingOverlay';
import { SshErrorCard } from './SshErrorCard';
import { LogDrawerToggle, SshSessionLogDrawer } from './SshSessionLogDrawer';

interface SshTabProps {
  /** Tab id — stable identifier used by the parent layout. */
  sessionKey: string;
  /** SSH host id this tab is bound to (Tab.sshHostId). */
  hostId: string;
}

/** A workspace tab whose PTY is an SSH channel rather than a local shell.
 *  Reuses xterm.js + the same theme/font subscriptions Terminal.tsx uses,
 *  but the data/IO adapter is `ssh_*` instead of `pty_*`, and the surface
 *  is overlaid with `<SshConnectingOverlay>` until the handshake finishes
 *  (or `<SshErrorCard>` if it fails). */
export function SshTab({ sessionKey, hostId }: SshTabProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const host = useSsh((s) => s.hosts.find((h) => h.id === hostId) ?? null);
  const hosts = useSsh((s) => s.hosts);
  const connect = useSsh((s) => s.connect);
  const disconnect = useSsh((s) => s.disconnect);

  // Pull the live session id (if any) from the workspace tab record so
  // remounts (e.g. tab moved across panes) re-bind to the same session.
  const tab = useWorkspace((s) => s.tabs.find((t) => t.id === sessionKey) ?? null);
  const sessionId = tab?.sshSessionId ?? null;
  const setTabSshSessionId = useWorkspace((s) => s.setTabSshSessionId);
  const removeTab = useWorkspace((s) => s.closeTab);

  const session = useSsh((s) => (sessionId ? s.sessions[sessionId] ?? null : null));
  const status = session?.status ?? 'idle';

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  // The handshake runs inside `connect`, so auth, timeout and host-key
  // failures throw before a session exists — this is where they land.
  const [connectError, setConnectError] = useState<string | null>(null);
  // Cancelling the password prompt leaves the error card to retry from.
  const [promptDismissed, setPromptDismissed] = useState(false);

  // Stable host meta for the connecting overlay.
  const hostLine = useMemo(
    () => (host ? `${host.username}@${host.host}:${host.port}` : ''),
    [host],
  );
  const hostName = host?.name ?? 'ssh';

  // ─── xterm + SSH plumbing ────────────────────────────────────────────
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    if (!host) return;

    let unlistens: Array<() => void> = [];
    let disposed = false;
    let currentSessionId: string | null = null;

    const initialSettings = useSettings.getState();

    const term = new XTerm({
      fontFamily: CODE_FONT_STACK,
      fontSize: initialSettings.fontSize,
      fontWeight: '400',
      fontWeightBold: '600',
      lineHeight: 1.32,
      letterSpacing: 0,
      cursorBlink: true,
      cursorStyle: 'bar',
      cursorWidth: 2,
      scrollback: 10_000,
      allowTransparency: true,
      smoothScrollDuration: 80,
      theme: { ...XTERM_THEME, background: '#00000000' }, // transparent: the pane colour shows through
    });

    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon());
    while (container.firstChild) container.removeChild(container.firstChild);
    term.open(container);
    // Lets the app-wide right-click menu copy from and paste into this shell.
    const unregister = registerTerminal(sessionKey, {
      paste: (text) => term.paste(text),
      selection: () => term.getSelection(),
      focus: () => term.focus(),
      text: () => '',
    });

    const safeFit = () => {
      try {
        fit.fit();
      } catch {
        /* container not measurable yet */
      }
    };
    safeFit();

    const decoder = new TextDecoder('utf-8');

    const boot = async () => {
      if (!isTauri) {
        term.writeln(
          '\x1b[38;2;212;214;220m  arc \x1b[0m\x1b[2mrunning outside Tauri — SSH disabled.\x1b[0m',
        );
        return;
      }
      try {
        // Shell output arrives on a per-connect raw channel wired up inside
        // `connect` before the command runs (no early-output race). Guard on
        // `disposed` so a late chunk can't write into a torn-down terminal.
        const id = await connect(hostId, term.cols, term.rows, (chunk) => {
          if (disposed) return;
          term.write(decoder.decode(chunk, { stream: true }));
        });
        if (disposed) {
          void useSsh.getState().disconnect(id).catch(() => {});
          return;
        }
        currentSessionId = id;
        setTabSshSessionId(sessionKey, id);

        unlistens.push(
          await onSshExit(id, (code) => {
            term.writeln(`\r\n\x1b[38;2;99;99;102m[session ended · ${code ?? '?'}]\x1b[0m`);
          }),
        );

        term.onData((data) => {
          if (currentSessionId) sshWrite(currentSessionId, data).catch(() => {});
        });
        term.onResize(({ cols, rows }) => {
          if (currentSessionId) sshResize(currentSessionId, cols, rows).catch(() => {});
        });
      } catch (err) {
        if (!disposed) setConnectError(String(err));
      }
    };

    void boot();

    // Live-update font + theme when the user changes them in Settings.
    const unsubAppearance = useSettings.subscribe((s, prev) => {
      if (s.fontSize !== prev.fontSize) {
        try {
          term.options.fontSize = s.fontSize;
          safeFit();
        } catch {
          /* term may be disposed */
        }
      }
    });

    const ro = new ResizeObserver(() => safeFit());
    ro.observe(container);

    // The tab's host div — where `arc:host-shown` is dispatched. CustomEvents
    // don't bubble down, so a listener on an inner wrapper never hears it.
    const hostEl = container.closest<HTMLElement>('[data-tab-host]');
    const onHostShown = () => {
      requestAnimationFrame(() => {
        if (disposed) return;
        safeFit();
        try {
          term.refresh(0, Math.max(0, term.rows - 1));
        } catch {
          /* terminal may be disposed */
        }
      });
    };
    hostEl?.addEventListener('arc:host-shown', onHostShown);

    return () => {
      disposed = true;
      unregister();
      ro.disconnect();
      hostEl?.removeEventListener('arc:host-shown', onHostShown);
      unsubAppearance();
      unlistens.forEach((u) => u());
      if (currentSessionId) void useSsh.getState().disconnect(currentSessionId).catch(() => {});
      setTabSshSessionId(sessionKey, undefined);
      try {
        term.dispose();
      } catch {
        /* addon cleanup races */
      }
    };
  }, [sessionKey, hostId, retryNonce, connect, setTabSshSessionId, host]);

  if (!host) {
    return (
      <EmptyState
        title="This host was removed"
        body="Its saved details are gone. Add it again under SSH hosts to reconnect."
      >
        <Button onClick={() => removeTab(sessionKey)}>Close tab</Button>
      </EmptyState>
    );
  }

  const failure = connectError ?? (status === 'error' ? session?.error ?? null : null);
  const needsPassword = passwordNeeded(failure, host);
  const passwordHost = needsPassword
    ? hosts.find((h) => h.id === needsPassword.hostId) ?? null
    : null;

  const retry = () => {
    if (sessionId) void disconnect(sessionId);
    setConnectError(null);
    setPromptDismissed(false);
    setTabSshSessionId(sessionKey, undefined);
    setRetryNonce((n) => n + 1);
  };

  const announcement = failure
    ? `Couldn't connect to ${hostName}`
    : status === 'connected'
      ? `Connected to ${hostName}`
      : status === 'closed'
        ? `Disconnected from ${hostName}`
        : isTauri
          ? `Connecting to ${hostName}`
          : '';

  const confirmDisconnect = async (id: string) => {
    const ok =
      status !== 'connected' ||
      (await askConfirm({
        title: `Disconnect from ${hostName}?`,
        body: 'Anything still running in this terminal stops.',
        confirmLabel: 'Disconnect',
        destructive: true,
      }));
    if (ok) void disconnect(id);
  };

  return (
    <div className="relative flex h-full w-full flex-col">
      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>
      <div className="flex items-center justify-between bg-bg-chrome px-3 py-1">
        <div className="flex items-center gap-2">
          <span
            aria-hidden
            className={cn(
              'inline-block h-1.5 w-1.5 rounded-full',
              statusDotClass(failure ? 'error' : status),
            )}
          />
          <span className="font-display text-xs text-fg-base">{hostName}</span>
          <span className="font-mono text-2xs text-fg-subtle">{hostLine}</span>
        </div>
        <div className="flex items-center gap-1">
          <LogDrawerToggle open={drawerOpen} onToggle={() => setDrawerOpen((v) => !v)} />
          {(status === 'connected' || status === 'connecting') && sessionId && (
            <Button size="sm" variant="ghost" onClick={() => void confirmDisconnect(sessionId)}>
              Disconnect
            </Button>
          )}
        </div>
      </div>

      <div className="relative flex-1 overflow-hidden">
        <div
          ref={containerRef}
          className="selectable absolute inset-0"
          data-session={sessionKey}
        />

        {/* Also while `connect` is still in flight (no session yet): the
            handshake, host-key prompt included, happens inside it. */}
        {isTauri && !failure && (sessionId ? status === 'connecting' : true) && (
          <SshConnectingOverlay
            sessionId={sessionId}
            hostName={hostName}
            hostLine={hostLine}
            onCancel={() => {
              if (sessionId) void disconnect(sessionId);
              removeTab(sessionKey);
            }}
          />
        )}

        {failure && (
          <SshErrorCard
            hostName={hostName}
            error={failure}
            onRetry={retry}
            onClose={() => removeTab(sessionKey)}
          />
        )}
        {needsPassword && passwordHost && !promptDismissed && (
          <PasswordPrompt
            host={passwordHost}
            rejected={needsPassword.rejected}
            onDone={retry}
            onCancel={() => setPromptDismissed(true)}
          />
        )}
      </div>

      {drawerOpen && sessionId && (
        <SshSessionLogDrawer
          sessionId={sessionId}
          hostName={hostName}
          onClose={() => setDrawerOpen(false)}
        />
      )}
    </div>
  );
}
