import React, { Component, Suspense, useEffect, type ErrorInfo, type ReactNode } from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { Splash } from './components/Splash';
import { rehydrateSettingsFromBroadcast, useSettings } from './state/settings';
import { onSettingsChanged, sessionLoad } from './lib/tauri';
import { installErrorLog } from './lib/errorLog';
import { getTerminal } from './lib/terminalRegistry';
import { useFiles } from './state/files';
import { useWorkspace } from './state/workspace';
import { acpSession, useAcpAgents } from './state/acpAgents';
import { useChatSessions } from './state/agentSessions';
import { TextContextMenu } from './components/TextContextMenu';
import './index.css';

installErrorLog();

// Test hook for apps/e2e. `VITE_ARC_E2E` is inlined at build time and only the
// e2e build sets it, so in every other bundle this branch is dead code and the
// imports it names are already part of the main chunk.
if (import.meta.env.VITE_ARC_E2E === '1') {
  (window as unknown as { __arcTest: unknown }).__arcTest = {
    useWorkspace,
    useFiles,
    getTerminal,
    sessionLoad,
    useAcpAgents,
    acpSession,
    useChatSessions,
  };
}

// Settings and Git are separate windows — each boots this same bundle with a
// `view` param, so neither belongs in the main window's entry chunk.
const SettingsPage = React.lazy(() =>
  import('./components/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
const GitPage = React.lazy(() =>
  import('./components/GitPage').then((m) => ({ default: m.GitPage })),
);

// One frontend bundle, three entry points. Standalone windows pass a `view`
// query param so main.tsx can dispatch — see rust/window.rs for the
// Settings and Git launchers.
const view =
  typeof window !== 'undefined'
    ? new URLSearchParams(window.location.search).get('view')
    : null;

function Root() {
  const hydrateSettings = useSettings((s) => s.hydrateSettings);

  // Both windows hydrate from SQLite on boot so themes/fonts apply
  // immediately, and both subscribe to `settings://changed` so a save
  // in one window propagates to the other.
  useEffect(() => {
    void hydrateSettings();
  }, [hydrateSettings]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void onSettingsChanged(() => {
      void rehydrateSettingsFromBroadcast();
    }).then((u) => {
      unlisten = u;
    });
    return () => {
      unlisten?.();
    };
  }, []);

  if (view === 'settings')
    return (
      <Suspense fallback={null}>
        <SettingsPage />
      </Suspense>
    );
  if (view === 'git')
    return (
      <Suspense fallback={null}>
        <GitPage />
      </Suspense>
    );
  return (
    <>
      <App />
      <Splash />
    </>
  );
}

/**
 * Last-resort boundary around the whole app. `TabErrorBoundary` only wraps tab
 * content, so a throw in the shell (Sidebar / TabBar / StatusBar /
 * App itself) would otherwise unmount everything to a blank white window with
 * no way out. This keeps a reload affordance on screen instead.
 */
class RootErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[app] crashed:', error, info.componentStack);
  }
  override render() {
    if (this.state.error) {
      return (
        <div
          style={{
            display: 'flex',
            height: '100vh',
            alignItems: 'center',
            justifyContent: 'center',
            textAlign: 'center',
            padding: 24,
            fontFamily: "'Inter Variable', Inter, system-ui, sans-serif",
            color: 'rgb(var(--fg-base, 232 234 237))',
            background: 'rgb(var(--bg-chrome, 19 21 24))',
          }}
        >
          <div style={{ maxWidth: 420 }}>
            <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 8 }}>Arc hit an error</div>
            <div style={{ fontSize: 12, opacity: 0.7, marginBottom: 16, wordBreak: 'break-word' }}>
              {this.state.error.message || 'unknown error'}
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                border: '1px solid var(--border-strong, rgba(255, 255, 255, 0.12))',
                borderRadius: 6,
                padding: '6px 14px',
                fontSize: 12,
                color: 'rgb(var(--fg-base, 232 234 237))',
                background: 'transparent',
                cursor: 'pointer',
              }}
            >
              Reload
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RootErrorBoundary>
      <Root />
      <TextContextMenu />
    </RootErrorBoundary>
  </React.StrictMode>,
);
