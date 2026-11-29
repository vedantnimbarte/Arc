import { useMemo, useState } from 'react';
import { ChevronLeft, GitBranch, RotateCcw } from 'lucide-react';
import { useSettings } from '../state/settings';
import { layoutModeOf, useWorkspace } from '../state/workspace';
import { AI_CLI_COMMANDS, AI_CLIS, type AiCliId, type AiCliInfo } from '../lib/tauri';
import { cn } from '../lib/cn';
import { createRaceWorktrees } from '../lib/agentRace';
import { useFiles } from '../state/files';
import { toastError } from '../state/toast';
import { friendlyError } from '../lib/friendlyError';
import { Button } from './ui';
import { AGENT_PANEL_W } from './agentPanelSize';

/** What each agent is, in a phrase, and how to get it. Shown in the launcher
 *  so a new user can tell thirteen names apart and knows what to do about the
 *  ones that aren't installed. Install hints that differ per OS point at the
 *  vendor's page rather than a shell one-liner that only works on one. */
export const AGENT_INFO: Record<AiCliId, { about: string; install: string; command?: boolean }> = {
  'claude-cli': { about: "Anthropic's coding agent", install: 'npm i -g @anthropic-ai/claude-code', command: true },
  'codex-cli': { about: "OpenAI's coding agent", install: 'npm i -g @openai/codex', command: true },
  'opencode-cli': { about: 'Open-source agent, works with many models', install: 'npm i -g opencode-ai', command: true },
  'kimi-code-cli': { about: "Moonshot AI's coding agent", install: 'uv tool install --python 3.13 kimi-cli', command: true },
  'gemini-cli': { about: "Google's coding agent", install: 'npm i -g @google/gemini-cli', command: true },
  'qwen-code-cli': { about: "Alibaba's Qwen coding agent", install: 'npm i -g @qwen-code/qwen-code', command: true },
  'cursor-agent-cli': { about: "Cursor's agent, in the terminal", install: 'Get it from cursor.com/cli' },
  'copilot-cli': { about: "GitHub's Copilot agent", install: 'npm i -g @github/copilot', command: true },
  'amp-cli': { about: "Sourcegraph's coding agent", install: 'npm i -g @sourcegraph/amp', command: true },
  'aider-cli': { about: 'Pair-programs and commits as it goes', install: 'python -m pip install aider-install', command: true },
  'crush-cli': { about: "Charm's terminal coding agent", install: 'npm i -g @charmland/crush', command: true },
  'droid-cli': { about: "Factory's coding agent", install: 'Get it from factory.ai' },
  'grok-cli': { about: "Coding agent for xAI's Grok models", install: 'npm i -g @vibe-kit/grok-cli', command: true },
  'pi-cli': { about: 'Small, extensible coding agent', install: 'npm i -g --ignore-scripts @earendil-works/pi-coding-agent', command: true },
  'wingman-cli': { about: 'Optional agent that pairs with Arc', install: 'Get it from github.com/vedantnimbarte/Wingman' },
};

/** How many agents one launch can start. Four is where a tiled grid stops
 *  being readable on a laptop display — past that the panes are too narrow to
 *  hold an agent's output without wrapping every line. */
const COUNTS = [1, 2, 3, 4] as const;

/** Rectangles, in a 24×18 box, for the pane arrangement ARC's dwindle produces
 *  at each count: split right, then down into the new pane, then right again.
 *  Drawn rather than iconified because the shape *is* the information — this
 *  is the one control that shows what the workspace will look like. */
const PANE_CELLS: Record<number, [number, number, number, number][]> = {
  1: [[0, 0, 24, 18]],
  2: [
    [0, 0, 11.25, 18],
    [12.75, 0, 11.25, 18],
  ],
  3: [
    [0, 0, 11.25, 18],
    [12.75, 0, 11.25, 8.25],
    [12.75, 9.75, 11.25, 8.25],
  ],
  4: [
    [0, 0, 11.25, 18],
    [12.75, 0, 11.25, 8.25],
    [12.75, 9.75, 5, 8.25],
    [19, 9.75, 5, 8.25],
  ],
};

/**
 * Miniature of what `n` agents will do to the workspace: the dwindle grid when
 * tiling, a tab strip when the workspace is tabbed. Honest about which of the
 * two you are actually going to get.
 */
function LayoutGlyph({ n, tabbed }: { n: number; tabbed: boolean }) {
  return (
    <svg viewBox="0 0 24 18" className="h-[18px] w-6 shrink-0" aria-hidden>
      {tabbed ? (
        <>
          {Array.from({ length: n }, (_, i) => (
            <rect
              key={i}
              x={i * (24 / n) + 0.5}
              y={0}
              width={24 / n - 1}
              height={4}
              rx={1}
              fill={i === 0 ? 'currentColor' : 'none'}
              stroke="currentColor"
              strokeWidth={1}
              opacity={i === 0 ? 0.9 : 0.5}
            />
          ))}
          <rect x={0.5} y={5.5} width={23} height={12} rx={1.5} fill="currentColor" opacity={0.16} />
        </>
      ) : (
        PANE_CELLS[n]!.map(([x, y, w, h], i) => (
          <rect key={i} x={x} y={y} width={w} height={h} rx={1.5} fill="currentColor" opacity={0.85} />
        ))
      )}
    </svg>
  );
}

/** Resolve after the browser has laid out and run resize observers. Two frames
 *  because the observer fires between them: React commits the new pane in one,
 *  the observer reports its size before the next.
 *
 *  The timeout is not belt-and-braces: `requestAnimationFrame` does not fire
 *  while the window is minimised or otherwise not painting, so a launch of
 *  several agents would stall midway if the user looked away right after
 *  clicking, and stay stalled until they came back. Spawning every agent
 *  matters more than the tidy grid, so time wins the race if frames stop. */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    requestAnimationFrame(() => requestAnimationFrame(finish));
    // Generous enough that two frames win this race whenever the window is
    // painting at all — even at 30fps that is ~66ms — so the fallback only
    // takes over when frames have genuinely stopped. Too short and it beats
    // rAF on a slow frame, the rects stay stale, and every split opens right.
    setTimeout(finish, 400);
  });
}

/** Split a start command into argv, honouring double quotes so a flag value
 *  with a space (`--system "be terse"`) survives. Deliberately not a shell:
 *  the command is spawned directly, so there is no expansion to emulate. */
export function parseCommand(input: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (const ch of input.trim()) {
    if (ch === '"') quoted = !quoted;
    else if (/\s/.test(ch) && !quoted) {
      if (cur) out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

interface Props {
  /** Agents the Rust detector actually found on PATH. Every supported agent is
   *  listed regardless; this only decides which are marked as found. */
  detected: AiCliInfo[];
  /** Return to the parent menu. Omit when the panel stands on its own — the
   *  header then drops the back control rather than showing a dead one. */
  onBack?: () => void;
  /** Close the surface hosting this panel — called after a launch. */
  onDone: () => void;
}

/**
 * Agent launch panel: pick one of the supported CLIs, choose how many copies
 * to start, adjust the command it runs, launch.
 *
 * Every agent in `AI_CLIS` is offered, not just the detected ones — the point
 * is to show what ARC supports. One that isn't on PATH is marked and still
 * launchable; it spawns a terminal that reports `command not found`, which is
 * a clearer answer than a tile that silently does nothing.
 */
export function AgentLauncher({ detected, onBack, onDone }: Props) {
  const launchAiCli = useWorkspace((s) => s.launchAiCli);
  const tabbed = useWorkspace((s) => layoutModeOf(s.workspaces, s.activeWorkspaceId) !== 'tiling');
  const agentCommands = useSettings((s) => s.agentCommands);
  const setAgentCommand = useSettings((s) => s.setAgentCommand);

  const ids = useMemo(() => Object.keys(AI_CLIS) as AiCliId[], []);
  const installed = useMemo(() => new Map(detected.map((c) => [c.id, c])), [detected]);
  // Default the selection to something that will actually run.
  const [selected, setSelected] = useState<AiCliId>(
    () => (detected[0]?.id as AiCliId | undefined) ?? ids[0]!,
  );
  // Installed first — that is the set the user is actually choosing from.
  // Both keep `AI_CLIS` order so an agent never moves around within its group.
  const available = useMemo(() => ids.filter((id) => installed.has(id)), [ids, installed]);
  const missing = useMemo(() => ids.filter((id) => !installed.has(id)), [ids, installed]);
  const [count, setCount] = useState(1);
  // The task every agent in this launch is given, and whether each gets its
  // own checkout to do it in.
  const [task, setTask] = useState('');
  const [isolate, setIsolate] = useState(false);
  const root = useFiles((s) => s.root);
  // `null` means "follow the stored/default command" — typing forks it, Reset
  // and switching agents return to following.
  const [draft, setDraft] = useState<string | null>(null);

  const command = draft ?? agentCommands[selected] ?? AI_CLI_COMMANDS[selected];
  const isDefault = command.trim() === AI_CLI_COMMANDS[selected];
  const runnable = parseCommand(command).length > 0;
  const label = AI_CLIS[selected];
  const found = installed.has(selected);
  const unit = tabbed ? 'tab' : 'pane';

  const pick = (id: AiCliId) => {
    setSelected(id);
    setDraft(null); // the command belongs to the agent, not the panel
  };

  const launch = () => {
    const argv = parseCommand(command);
    if (argv.length === 0) return;
    setAgentCommand(selected, command);
    const [bin, ...args] = argv;
    // Prefer the detector's absolute path, but only while the user is running
    // the command it found — an edited binary name has to go back through PATH.
    const hit = installed.get(selected);
    const path = hit && bin === AI_CLI_COMMANDS[selected] ? hit.path : bin!;
    const goal = task.trim();
    onDone();
    void (async () => {
      // Isolation first: if the checkouts cannot be made, nothing should spawn.
      // Racing agents that all land in the same tree is the failure this whole
      // option exists to prevent, so falling back to it silently would be worse
      // than not launching.
      let worktrees: { path: string; branch: string }[] = [];
      if (isolate && root) {
        try {
          worktrees = await createRaceWorktrees(root, goal || label, count, label);
        } catch (err) {
          toastError(`Couldn't make separate copies for the agents. ${friendlyError(err).message}`);
          return;
        }
      }

      for (let i = 0; i < count; i++) {
        const wt = worktrees[i];
        await launchAiCli(
          { id: selected, label, path },
          {
            // The task goes on the agent's own command line, which every CLI
            // here accepts as a positional prompt — typing it into the PTY
            // instead would race the program's startup.
            args: goal ? [...args, goal] : args,
            title: count > 1 ? `${label} ${i + 1}` : label,
            // Each racing agent starts in its own checkout. The pane header
            // already renders a branch pill from a terminal's cwd, so which
            // result you are looking at labels itself.
            cwd: wt?.path,
          },
        );
        // Yield a frame between launches. `addTab` picks its split direction
        // from `dwindleSide`, which reads pane rects kept current by a
        // ResizeObserver — firing all four synchronously outruns that observer,
        // so every split would read the original wide pane and open to the
        // right, leaving four unreadable columns instead of a grid.
        if (i < count - 1) await nextFrame();
      }
    })();
  };

  const info = AGENT_INFO[selected];

  return (
    <div className="flex flex-col" style={{ width: AGENT_PANEL_W }}>
      <header className="flex items-center gap-2 px-3 pb-1 pt-2.5">
        {onBack && (
          <button
            onClick={onBack}
            aria-label="Back"
            className="-ml-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-fg-subtle transition-colors hover:bg-bg-hover hover:text-fg-base"
          >
            <ChevronLeft size={14} strokeWidth={2} />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-sm font-semibold tracking-tight text-fg-base">
            Start an agent
          </h2>
          <p className="font-display text-2xs text-fg-subtle">
            Coding agents run in a terminal {unit} and work on your files. {installed.size} of{' '}
            {ids.length} installed.
          </p>
        </div>
      </header>

      {/* Installed first — that is the set the user is actually choosing from;
          the rest each say how to get them. Fifteen agents overflow this box in
          every combination, so the fade is unconditional: a hard clip mid-row
          reads as a rendering fault, a fade reads as "more below". */}
      <div
        className={cn(
          'scrollbar-thin max-h-[236px] overflow-y-auto px-3 pt-2',
          '[mask-image:linear-gradient(to_bottom,black_calc(100%-16px),transparent)]',
        )}
      >
        {available.length > 0 && (
          <>
            <SectionLabel>Installed</SectionLabel>
            <div className="flex flex-col gap-0.5 pb-2">
              {available.map((id) => {
                const custom = agentCommands[id];
                return (
                  <AgentRow
                    key={id}
                    id={id}
                    active={id === selected}
                    title={installed.get(id)!.path}
                    hint={AGENT_INFO[id].about}
                    // A customised command shows without opening the field below.
                    aside={custom && custom !== AI_CLI_COMMANDS[id] ? custom : undefined}
                    onPick={pick}
                  />
                );
              })}
            </div>
          </>
        )}

        <SectionLabel>Not installed</SectionLabel>
        {available.length === 0 && (
          // The empty case is the one that needs direction, not a shrug.
          <p className="-mt-1 pb-2 font-display text-2xs leading-relaxed text-fg-subtle">
            Install one with the command under its name, then open this menu again.
          </p>
        )}
        <div className="flex flex-col gap-0.5 pb-2">
          {missing.map((id) => (
            <AgentRow
              key={id}
              id={id}
              active={id === selected}
              title={`${AGENT_INFO[id].about}. ${AGENT_INFO[id].install}`}
              hint={AGENT_INFO[id].install}
              mono={AGENT_INFO[id].command}
              muted
              onPick={pick}
            />
          ))}
        </div>
      </div>

      <div className="px-3 pt-3">
        <SectionLabel>How many</SectionLabel>
        <div className="flex items-stretch gap-1">
          {COUNTS.map((n) => {
            const on = n === count;
            return (
              <button
                key={n}
                onClick={() => setCount(n)}
                aria-pressed={on}
                aria-label={`${n} ${n === 1 ? unit : `${unit}s`}`}
                className={cn(
                  'flex flex-1 flex-col items-center gap-1 rounded-lg py-2',
                  'font-display text-2xs font-medium tabular-nums',
                  'transition-colors duration-150',
                  on
                    ? 'bg-surface-3 text-fg-base'
                    : 'bg-surface-1 text-fg-subtle hover:bg-bg-hover hover:text-fg-muted',
                )}
              >
                <LayoutGlyph n={n} tabbed={tabbed} />
                {n}
              </button>
            );
          })}
        </div>
        <p className="pt-1 font-display text-2xs text-fg-subtle">
          {count === 1
            ? `One copy of ${label}, in a new ${unit}.`
            : `${count} copies of ${label}, each in its own ${unit}.`}
        </p>
      </div>

      <div className="px-3 pt-3">
        <SectionLabel>Task (optional)</SectionLabel>
        <input
          value={task}
          onChange={(e) => setTask(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && runnable) launch();
          }}
          placeholder={count > 1 ? 'What should they all work on?' : 'What should it work on?'}
          aria-label="Task"
          className={cn(
            'w-full rounded-lg bg-bg-base px-2.5 py-1.5',
            'font-display text-xs text-fg-base placeholder:text-fg-subtle',
            'focus:outline-none focus:ring-1 focus:ring-accent/50',
          )}
        />

        {/* Racing the same task only means anything if the agents cannot see
            each other's edits, so this is offered as soon as there is more
            than one — but it works for a single run too, as a scratch branch. */}
        <button
          onClick={() => setIsolate((v) => !v)}
          disabled={!root}
          aria-pressed={isolate}
          className={cn(
            'mt-1.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left',
            'transition-colors duration-150 disabled:opacity-40',
            isolate
              ? 'bg-surface-3 text-fg-base'
              : 'bg-surface-1 text-fg-muted hover:bg-bg-hover hover:text-fg-base',
          )}
        >
          <GitBranch size={12} strokeWidth={2} className="shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block font-display text-xs tracking-tight">
              {count > 1 ? 'Give each its own checkout' : 'Work in its own checkout'}
            </span>
            <span className="block truncate font-display text-2xs text-fg-subtle">
              {root
                ? isolate
                  ? 'A separate copy on a new branch, so edits never collide'
                  : 'Off: edits go straight into this folder'
                : 'Open a git folder to use this'}
            </span>
          </span>
        </button>
      </div>

      <div className="px-3 pt-3">
        <div className="flex items-center justify-between">
          <SectionLabel>Command</SectionLabel>
          <button
            onClick={() => {
              setDraft(null);
              setAgentCommand(selected, '');
            }}
            disabled={isDefault}
            className={cn(
              'mb-1.5 flex items-center gap-1 font-display text-2xs text-fg-subtle transition-colors',
              isDefault ? 'cursor-default opacity-40' : 'hover:text-fg-base',
            )}
          >
            <RotateCcw size={10} strokeWidth={2} />
            Reset
          </button>
        </div>
        <input
          value={command}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && runnable) launch();
          }}
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          aria-label="Start command"
          className={cn(
            'w-full rounded-lg bg-bg-base px-2.5 py-1.5',
            'font-mono text-xs text-fg-base placeholder:text-fg-subtle',
            'focus:outline-none focus:ring-1 focus:ring-accent/50',
          )}
        />
      </div>

      <div className="p-3">
        <Button variant="primary" onClick={launch} disabled={!runnable} className="w-full">
          Start {count} {label} {count === 1 ? unit : `${unit}s`}
        </Button>
        {!found && (
          // Direction, not an apology — say what to do about it.
          <p className="pt-1.5 text-center font-display text-2xs leading-relaxed text-fg-subtle">
            {label} isn&rsquo;t installed yet, so this will fail.{' '}
            {info.command ? (
              <>
                Install it with <code className="font-mono">{info.install}</code>.
              </>
            ) : (
              `${info.install}.`
            )}
          </p>
        )}
      </div>
    </div>
  );
}

/** One agent in the list: its name and a quiet second line — what it is when
 *  installed, how to install it when not. */
function AgentRow({
  id,
  active,
  title,
  hint,
  aside,
  mono,
  muted,
  onPick,
}: {
  id: AiCliId;
  active: boolean;
  title: string;
  hint: string;
  aside?: string;
  mono?: boolean;
  muted?: boolean;
  onPick: (id: AiCliId) => void;
}) {
  return (
    <button
      onClick={() => onPick(id)}
      aria-pressed={active}
      title={title}
      className={cn(
        'flex items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors duration-150',
        active
          ? 'bg-surface-3 text-fg-base'
          : cn('hover:bg-bg-hover hover:text-fg-base', muted ? 'text-fg-subtle' : 'text-fg-muted'),
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate font-display text-xs tracking-tight">{AI_CLIS[id]}</span>
        <span
          className={cn('block truncate text-2xs text-fg-subtle', mono ? 'font-mono' : 'font-display')}
        >
          {hint}
        </span>
      </span>
      {aside && (
        <span className="max-w-[40%] shrink-0 truncate font-mono text-2xs text-fg-subtle">{aside}</span>
      )}
    </button>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <div className="mb-1.5 font-display text-2xs font-medium text-fg-subtle">{children}</div>;
}
