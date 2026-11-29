import { useEffect } from 'react';
import { Bot, RefreshCw, Sparkles, Terminal, type LucideIcon } from 'lucide-react';
import { useFiles, type AgentPanelTab } from '../state/files';
import { acpSession, expandToWindow, useAcpAgents } from '../state/acpAgents';
import { ClaudePanel, SessionChat } from './claude/ClaudePanel';
import { AgentConfigPickers } from './claude/AgentConfigPickers';
import { WingmanPanel } from './wingman/WingmanPanel';
import { cn } from '../lib/cn';
import { rovingKeyDown } from '../lib/focus';
import { PanelTitle } from './PanelTitle';
import { EmptyState, Button } from './ui';
import { useClaudeCode } from '../state/claudeCode';
import { useWingman } from '../state/wingman';

/** The agents Arc can drive without a terminal, and so can host a chat for.
 *
 *  Membership is not a style choice: Claude Code ships a documented
 *  non-interactive mode (`--output-format stream-json`), Wingman serves an
 *  HTTP/SSE API, and the ACP agents appended at runtime speak the Agent Client
 *  Protocol (see rust/acp). That is what lets ARC render a conversation instead
 *  of a terminal. CLIs with none of these launch as terminal tabs from the
 *  agent launcher. */
const AGENT_TABS: { id: AgentPanelTab; label: string; Icon: LucideIcon }[] = [
  { id: 'claude', label: 'Claude Code', Icon: Sparkles },
  { id: 'wingman', label: 'Wingman', Icon: Bot },
];

/**
 * The Agents sidebar view: one home for the agents ARC talks to directly,
 * with a switcher above whichever conversation is showing.
 *
 * Every panel reduces the same event vocabulary (`text_delta`, `tool_start`,
 * `tool_result`, …) — see the header of `rust/claude-code` — so Claude Code
 * and the ACP agents share one chat component over different transports.
 */
export function AgentsPanel() {
  const stored = useFiles((s) => s.agentPanelTab);
  const setTab = useFiles((s) => s.setAgentPanelTab);
  const acp = useAcpAgents((s) => s.providers);
  const acpStatus = useAcpAgents((s) => s.status);
  const detectAcp = useAcpAgents((s) => s.detect);

  const claudeStatus = useClaudeCode((s) => s.status);
  const detectClaude = useClaudeCode((s) => s.detect);
  const wingmanOn = useWingman((s) => s.status === 'connected');

  useEffect(() => {
    if (acpStatus === 'checking') void detectAcp();
  }, [acpStatus, detectAcp]);
  useEffect(() => {
    if (claudeStatus === 'checking') void detectClaude();
  }, [claudeStatus, detectClaude]);

  // Nothing to talk to: say what agents are rather than showing the Claude
  // tab's "not installed" note under a switcher of agents you don't have.
  if (claudeStatus === 'unavailable' && acpStatus === 'ready' && acp.length === 0 && !wingmanOn) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex shrink-0 items-center px-3 py-2">
          <PanelTitle view="agents" />
        </div>
        <EmptyState
          icon={Sparkles}
          title="No agents installed"
          body={
            <>
              Coding agents such as Claude Code or Gemini CLI read your project and make changes
              for you. Install one and you can chat with it here. To see the agents Arc supports,
              choose New &rarr; Agents in the title bar.
            </>
          }
        >
          <Button
            icon={RefreshCw}
            onClick={() => {
              void detectClaude();
              void detectAcp();
            }}
          >
            Check again
          </Button>
        </EmptyState>
      </div>
    );
  }

  const tabs = [
    ...AGENT_TABS,
    ...acp.map((p) => ({ id: p.id as AgentPanelTab, label: p.label, Icon: Terminal })),
  ];
  // A remembered ACP agent that has since been uninstalled falls back to Claude.
  const tab = tabs.some((t) => t.id === stored) ? stored : 'claude';
  const provider = acp.find((p) => p.id === tab);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center px-3 py-2">
        <PanelTitle view="agents" />
      </div>
      <div
        role="tablist"
        aria-label="Agents"
        onKeyDown={(e) => rovingKeyDown(e, '[role="tab"]', 'horizontal')}
        className="flex shrink-0 flex-wrap items-center gap-0.5 px-1.5 pb-1.5"
      >
        {tabs.map(({ id, label, Icon }) => {
          const active = id === tab;
          return (
            <button
              key={id}
              role="tab"
              id={`agent-tab-${id}`}
              aria-selected={active}
              aria-controls="agent-tabpanel"
              tabIndex={active ? 0 : -1}
              onClick={() => setTab(id)}
              title={label}
              className={cn(
                'flex min-w-[5.5rem] flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1',
                'font-display text-xs font-medium tracking-tight transition-colors duration-150',
                active ? 'bg-surface-3 text-fg-base' : 'text-fg-muted hover:bg-bg-hover hover:text-fg-base',
              )}
            >
              <Icon size={12} strokeWidth={2} className="shrink-0" aria-hidden />
              <span className="truncate">{label}</span>
            </button>
          );
        })}
      </div>

      {/* Keyed so each agent's panel remounts on switch, replaying its own
          empty/installing states rather than showing the other's scroll
          position. The conversations live in their stores, not here. */}
      <div
        className="flex min-h-0 flex-1 flex-col"
        key={tab}
        role="tabpanel"
        id="agent-tabpanel"
        aria-labelledby={`agent-tab-${tab}`}
      >
        {provider ? (
          <SessionChat
            store={acpSession(provider.id)}
            agent={provider.label}
            onExpand={() =>
              expandToWindow(acpSession(provider.id), {
                provider: provider.id,
                title: provider.label,
              })
            }
            pickers={
              <AgentConfigPickers
                store={acpSession(provider.id)}
                provider={provider.id}
                className="w-auto max-w-[9rem]"
              />
            }
          />
        ) : tab === 'wingman' ? (
          <WingmanPanel />
        ) : (
          <ClaudePanel />
        )}
      </div>
    </div>
  );
}
