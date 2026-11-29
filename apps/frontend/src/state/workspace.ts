import { create } from 'zustand';
import { dwindleSide } from '../lib/paneMetrics';
import {
  AI_CLI_COMMANDS,
  fsDefaultRoot,
  fsScratchFile,
  isTauri,
  ptyListAiClis,
  sessionLoad,
  sessionSaveTabs,
  type AiCliId,
  type AiCliInfo,
  type SshHost,
  type TabInput,
} from '../lib/tauri';
import { useAgentRun } from './agentRun';
import { useFiles } from './files';
import { useSettings } from './settings';
import { useReveal } from './reveal';
import { nextGroupColor, type TabGroupColorId } from '../lib/tabGroups';

/** How a workspace arranges the tabs it holds.
 *
 *  `tiling` — every new tab dwindle-splits the focused pane, one tab per pane,
 *  each pane wearing a single-tab `PaneHeader`. This is the original model and
 *  stays the default (an absent `mode` reads as tiling, so nothing migrates).
 *
 *  `standard` — new tabs append to the focused pane and each pane wears a
 *  multi-tab strip, the way an ordinary editor behaves. Manual splits stay
 *  available in both modes; only *automatic* splitting differs.
 *
 *  `floating` — one leaf like `standard`, but its `tabIds` are kept
 *  most-recent-first: the head is the maximized window, the rest render as a
 *  card stack beside it. No splits. */
export type LayoutMode = 'tiling' | 'standard' | 'floating';

/** Picker / cycle order for the layout modes. */
export const LAYOUT_MODES: readonly LayoutMode[] = ['tiling', 'standard', 'floating'];

/** A named container of tabs. Switching the active workspace changes which
 *  tabs the grid shows; every other workspace's tabs stay mounted (PTYs alive)
 *  offscreen. Metadata only — membership lives on `tab.workspaceId`. Persisted
 *  additively inside the layout envelope, so no schema change is needed. */
export interface WorkspaceMeta {
  id: string;
  name: string;
  /** Optional emoji shown on the rail icon. Falls back to the name's initials
   *  when unset. */
  icon?: string;
  /** Optional colour for the rail icon, from the shared tab-group palette.
   *  Auto-assigned on create; user-overridable via the icon picker. */
  color?: TabGroupColorId;
  /** Layout mode for this workspace. Undefined means `tiling` — that's what
   *  makes every pre-existing session keep its behaviour without a migration.
   *  Persists for free: `WorkspaceMeta` already round-trips through the layout
   *  envelope's `workspaces` array. */
  mode?: LayoutMode;
}

export interface Tab {
  id: string;
  title: string;
  kind:
    | 'terminal'
    | 'editor'
    | 'preview'
    | 'apiclient'
    | 'ssh'
    | 'diff'
    | 'db'
    | 'github'
    | 'merge'
    | 'claude'
    | 'wingman-board'
    | 'wingman-review'
    | 'agent-runs'
    | 'usage'
    | 'memory';
  /** Which workspace this tab belongs to. Every tab has one after hydrate;
   *  new tabs inherit the active workspace (stamped in `addTab`). */
  workspaceId?: string;
  /** Group this tab belongs to (Chrome-style tab grouping), or undefined for
   *  a free tab. Membership is a within-leaf concept: a group's tabs always
   *  live in one leaf and render contiguously. Persisted via the layout
   *  envelope (see `serializeLayout`), not a tab column. */
  groupId?: string;
  /** PTY id for terminal tabs. Transient — stripped from persisted state. */
  ptyId?: string;
  /** Directory this tab's shell should *start* in, overriding the file tree's
   *  root. Set by the agent launcher when it isolates each agent in its own
   *  git worktree. Transient: a restored tab has no worktree to return to, so
   *  it opens at the tree root like any other. Distinct from `cwd`, which is
   *  an observation of where the shell has since wandered. */
  launchCwd?: string;
  /** Best-effort current working directory of a terminal tab, tracked live
   *  from OSC 7 / cd-sniffing. Powers the per-cell git-branch pill in the
   *  grid, and is persisted (terminal blob) so a relaunched tab starts where
   *  its shell last was — see `restoreCwd`. */
  cwd?: string;
  /** Directory a tab restored at launch should spawn in: the `cwd` it had
   *  when ARC closed. Set only by `hydrate`, read once by the spawn, and
   *  ignored when the directory no longer exists. */
  restoreCwd?: string;
  /** Which agent CLI this terminal tab runs, when it was opened from the
   *  agent launcher. Persisted, unlike `shellOverride` (a binary path that
   *  may not survive a relaunch), so a restored tab can re-launch the agent
   *  when `relaunchAgentTabs` is on. */
  agentCliId?: AiCliId;
  /** Absolute path for editor tabs (read on mount). */
  filePath?: string;
  /** URL loaded by a preview tab. Persisted so the iframe restores on
   *  relaunch with the last-viewed dev-server URL. */
  previewUrl?: string;
  /** Opaque JSON blob owned by the ApiClient component — sub-tab list,
   *  drafts, left-rail collapsed flag, last-seen response. Persisted as
   *  TEXT so this row survives schema additions inside the blob. */
  apiClientState?: string;
  /** Terminal profile this tab was opened with (Settings → Terminal). Unlike
   *  `shellOverride` this IS persisted — via the per-kind JSON blob — so a
   *  restored tab comes back as the same shell the user chose. An id whose
   *  profile has since been deleted falls back to the default shell. */
  profileId?: string;
  /** Override the default shell binary for a terminal tab — used by the
   *  AI CLI launchers (Claude Code / Codex / OpenCode). Transient: not
   *  persisted across restarts (the tab would come back as a regular shell). */
  shellOverride?: string;
  /** Extra args for `shellOverride` — used by the Wingman launcher to run a
   *  subcommand (`pilot run <goal>`) or headless `--print <prompt>`. Transient,
   *  like `shellOverride`. */
  shellArgs?: string[];
  /** One-shot command written to the tab's PTY once the shell spawns — used
   *  by the task runner to run a `package.json` script in a fresh shell.
   *  Transient (whitelisted out of persistence), like `shellOverride`, so a
   *  restored tab comes back as a plain shell rather than re-running. */
  runCommand?: string;
  /** SSH host id for `kind: 'ssh'` tabs. Persisted so an SSH tab restores
   *  after relaunch — the tab opens in `idle` state and the user clicks
   *  Reconnect to redial. */
  sshHostId?: string;
  /** Live SSH session id, set by SshTab after `sshConnect` resolves.
   *  Transient — never persisted (the session is gone after a relaunch). */
  sshSessionId?: string;
  /** Git repository root for `kind: 'diff'` tabs. */
  diffRoot?: string;
  /** Diff scope for `kind: 'diff'` tabs. */
  diffScope?: 'worktree' | 'staged' | 'head';
  /** Set instead of `diffScope` when the tab shows one file as it changed in
   *  a single past commit: the commit and the parent it is diffed against.
   *  History is immutable, so these tabs are read-only — no hunk staging. */
  diffCommit?: { oid: string; short: string; parent: string };
  /** Git repository root for `kind: 'merge'` tabs. The conflicted file is in
   *  `filePath`; the merge view reads and rewrites it in place. */
  mergeRoot?: string;
  /** Saved connection id for `kind: 'db'` tabs. Persisted so the tab comes
   *  back pointing at the same database (disconnected — the user reconnects). */
  dbConnectionId?: string;
}

/** A Chrome-style tab group: a named, colour-coded, collapsible container for
 *  a contiguous run of tabs within a single leaf. The membership lives on the
 *  tabs (`tab.groupId`); this record holds only the group's own metadata. */
export interface TabGroup {
  id: string;
  /** Display name. Empty string renders as a colour-only pill (Chrome's
   *  unnamed-group affordance). */
  name: string;
  color: TabGroupColorId;
  /** When true the strip hides the member pills and shows only the chip. */
  collapsed: boolean;
}

// ─── Pane layout tree ─────────────────────────────────────────────────────
//
// The recursive structure that describes how tabs are arranged into split
// panes. The `tabs[]` array stays flat (the source of truth for "what's
// open"); the tree only references tabs by id. Moving a tab between panes
// is therefore a pure tree edit — the underlying React component (and PTY)
// never unmounts.

/** A terminal pane holding an ordered list of tabs and one active pick. */
export interface PaneLeaf {
  kind: 'leaf';
  id: string;
  tabIds: string[];
  activeTabId: string | null;
}

/** A split node containing two-or-more children laid out horizontally
 *  (left↔right) or vertically (top↔bottom). `sizes` are percentages that
 *  sum to ~100; `react-resizable-panels` clamps them in the UI. */
export interface PaneSplit {
  kind: 'split';
  id: string;
  direction: 'horizontal' | 'vertical';
  children: PaneNode[];
  sizes: number[];
}

export type PaneNode = PaneLeaf | PaneSplit;

/** Versioned envelope for the JSON column. Bump when the shape changes
 *  incompatibly so older binaries can degrade gracefully. */
export interface SerializedLayout {
  v: 1;
  root: PaneNode;
  focusedPaneId: string;
  /** Tab-group metadata. Optional + additive so the envelope stays v:1 — older
   *  binaries ignore these fields, newer ones rehydrate the groups. */
  groups?: TabGroup[];
  /** tabId → groupId membership map. Kept beside `groups` (rather than on the
   *  tab rows) so a single column round-trips the whole grouping. */
  groupAssignments?: Record<string, string>;
  /** Workspace metadata + the active one. Additive (v:1) so older binaries
   *  ignore it and newer ones restore the workspace set. */
  workspaces?: WorkspaceMeta[];
  activeWorkspaceId?: string;
  /** tabId → workspaceId membership. Same pattern as `groupAssignments`. */
  tabWorkspaces?: Record<string, string>;
}

interface WorkspaceState {
  tabs: Tab[];
  activeTabId: string | null;
  /** Root of the pane-layout tree for the ACTIVE workspace. Always non-null
   *  after hydrate. Each workspace owns its own split layout; the inactive
   *  ones are parked in `layoutStash`. */
  layout: PaneNode;
  /** Which leaf currently has keyboard focus. Mirrors the leaf's
   *  `activeTabId` into `activeTabId` above for legacy consumers. */
  focusedPaneId: string;
  /** Parked layouts for the non-active workspaces, keyed by workspace id.
   *  In-memory only (not persisted) — on reload each non-active workspace
   *  reseeds a single-leaf layout from its tabs on first switch. */
  layoutStash: Record<string, { layout: PaneNode; focusedPaneId: string }>;
  /** Parked pane trees per (workspace, layout mode), keyed `${wsId}:${mode}`.
   *  Toggling the mode parks the tree you're leaving and restores the one you
   *  return to, so a round trip doesn't cost you hand-dragged pane sizes. A
   *  stash that no longer covers the workspace's tabs is discarded and the
   *  tree rebuilt from scratch (see `setLayoutMode`).
   *
   *  ponytail: in-memory only, mirroring `layoutStash` — a relaunch rebuilds
   *  rather than restores. Persist per-mode trees in the envelope if that bites. */
  modeStash: Record<string, PaneNode>;
  /** When set, this leaf is zoomed to fill the whole area (grid-style
   *  maximize). Transient UI state — not persisted; cleared on switch. */
  maximizedPaneId: string | null;
  /** Per-tab dirty flag — set by the Editor when its buffer diverges
   *  from the last-saved content on disk. Kept off the Tab itself so
   *  it doesn't get accidentally persisted. */
  tabDirty: Record<string, boolean>;
  /** Per-tab "a command is running" flag, driven by OSC 133 C/D markers.
   *  Transient (not persisted) — powers the pane header's status dot. */
  tabRunning: Record<string, boolean>;
  /** Chrome-style tab groups. Metadata only — membership is on the tabs. */
  tabGroups: TabGroup[];
  /** All workspaces (named tab containers). Always ≥1 after hydrate. */
  workspaces: WorkspaceMeta[];
  /** The workspace whose tabs the grid currently shows. */
  activeWorkspaceId: string;
  /** SQLite session id; null until `hydrate()` has run. Used as the key for
   *  every persistence write. */
  sessionId: string | null;
  /** Becomes true after the first hydrate() call (success or failure).
   *  Components can use this to delay any "write" side effects. */
  hydrated: boolean;
  /** Non-null while the Wingman goal/prompt dialog is open. Holds the mode
   *  awaiting user input and the resolved CLI so submit can launch without
   *  re-scanning PATH. Transient (never persisted). */
  wingmanPrompt: { mode: 'pilot' | 'headless'; cli: AiCliInfo } | null;
  /** Last few tabs closed per workspace (newest last), for Ctrl+Shift+T.
   *  In-memory only, like `modeStash` — a relaunch clears it rather than
   *  restoring it, since "undo a close from three sessions ago" isn't
   *  really undo any more. Capped per workspace in `closeTab`. */
  closedTabs: Tab[];
  addTab: (tab: Tab) => void;
  closeTab: (id: string) => void;
  /** Reopens the most recently closed tab in the ACTIVE workspace, if any —
   *  a no-op otherwise. Terminal tabs come back as a fresh shell on the same
   *  profile (the PTY was already killed on close; nothing to resume). */
  reopenClosedTab: () => void;
  setActive: (id: string) => void;
  renameTab: (id: string, title: string) => void;
  // ─── Tab groups (Chrome-style) ──────────────────────────────────────────
  /** Create a new group from one or more tabs that share a leaf. The members
   *  are reordered contiguous and the group becomes the tabs' owner. Returns
   *  the new group id. Tabs not in the first tab's leaf are ignored. */
  groupTabs: (tabIds: string[], opts?: { name?: string; color?: TabGroupColorId }) => string;
  /** Add a single tab to an existing group. The tab must share the group's
   *  leaf; cross-leaf adds are a no-op (the UI only offers same-leaf groups). */
  addTabToGroup: (tabId: string, groupId: string) => void;
  /** Remove one tab from its group, keeping the group (unless it empties). */
  removeTabFromGroup: (tabId: string) => void;
  /** Rename a group. Empty string is allowed (colour-only chip). */
  renameGroup: (groupId: string, name: string) => void;
  /** Recolour a group. */
  setGroupColor: (groupId: string, color: TabGroupColorId) => void;
  /** Collapse/expand a group. Collapsing while the active tab is inside moves
   *  focus to the nearest tab outside the group, mirroring Chrome. */
  toggleGroupCollapsed: (groupId: string) => void;
  /** Disband a group but keep every member tab open and ungrouped. */
  ungroupGroup: (groupId: string) => void;
  /** Close every tab in a group. Falls back to ungroup if it would empty the
   *  whole workspace. */
  closeGroup: (groupId: string) => void;
  setTabPtyId: (id: string, ptyId: string | undefined) => void;
  setTabCwd: (id: string, cwd: string) => void;
  /** Turn a restored tab back into an agent tab (or, with `agentCliId`
   *  undefined, forget that it ever was one). Only called before the PTY
   *  spawns. */
  setTabAgentLaunch: (
    id: string,
    patch: Pick<Tab, 'shellOverride' | 'shellArgs' | 'agentCliId'>,
  ) => void;
  /** Agent tabs whose agent has stopped and is waiting on the user — turn
   *  ended, bell, or gone quiet. Cleared by typing into the tab or by the
   *  agent printing again. Transient. */
  agentWaiting: Record<string, { reason: string; at: number }>;
  setAgentWaiting: (id: string, reason: string | null) => void;
  /** Agent tabs whose agent process has exited, with when. Cleared when the
   *  tab starts a new process or closes. Transient. */
  agentExited: Record<string, number>;
  setAgentExited: (id: string, exited: boolean) => void;
  /** Mirror keystrokes typed into any terminal of the active workspace into
   *  all its other terminals (tmux `synchronize-panes`). Transient. */
  broadcastInput: boolean;
  toggleBroadcastInput: () => void;
  // ─── Workspaces ─────────────────────────────────────────────────────────
  /** Create a new workspace, switch to it, and open a fresh terminal in it.
   *  Returns the new workspace id. */
  createWorkspace: (name?: string) => string;
  renameWorkspace: (id: string, name: string) => void;
  /** Set a workspace's rail icon (emoji) and/or colour. */
  setWorkspaceIcon: (id: string, patch: { icon?: string; color?: TabGroupColorId }) => void;
  /** Delete a workspace and close all its tabs (killing their PTYs). No-op if
   *  it's the only workspace. */
  deleteWorkspace: (id: string) => void;
  /** Make `id` the active workspace (grid shows its tabs). */
  switchWorkspace: (id: string) => void;
  /** Switch the ACTIVE workspace's layout mode. Entering `standard` flattens
   *  the pane tree into one leaf holding every tab in pane order; entering
   *  `tiling` restores the tree you left (or re-tiles when the stash is stale).
   *  No-op when the workspace is already in `mode`. */
  setLayoutMode: (mode: LayoutMode) => void;
  /** Cycle the active workspace through `LAYOUT_MODES`. */
  toggleLayoutMode: () => void;
  /** Move a tab into another workspace and switch to it there. The tab lands
   *  the way the target's layout mode opens a new tab; the target's own pane
   *  tree is kept. */
  moveTabToWorkspace: (tabId: string, workspaceId: string) => void;
  setTabDirty: (id: string, dirty: boolean) => void;
  setTabRunning: (id: string, running: boolean) => void;
  /** Find an existing editor tab for `path`, or create one and focus it.
   *  When `forceNew` is true a new tab is always created (used by the
   *  Duplicate-tab action so the user gets a second view of the file).
   *  When `line` (1-based) is set, the opened editor scrolls to and selects
   *  that line — used by clicked terminal path links carrying `:line`. */
  openFile: (
    path: string,
    title?: string,
    opts?: { forceNew?: boolean; line?: number },
  ) => string;
  /** Open a git diff tab for a file. Re-focuses an existing diff tab for the
   *  same path+scope rather than duplicating it. */
  openDiff: (absPath: string, root: string, scope: 'worktree' | 'staged' | 'head') => string;
  /** One file as a single commit changed it. */
  openCommitDiff: (
    absPath: string,
    root: string,
    commit: { oid: string; short: string; parent: string },
  ) => string;
  /** Open (or focus) the three-way merge view for a conflicted file. */
  openMerge: (absPath: string, root: string) => string;
  /** Open a throwaway buffer for jotting — a real file under the app data
   *  dir, so it saves, highlights and restores like any other editor tab.
   *  `ext` picks the language (default `md`). */
  openScratch: (ext?: string) => Promise<string | null>;
  /** Open a database client tab, optionally pre-selecting a saved connection. */
  openDbClient: (connectionId?: string) => string;
  /** Remember which saved connection a db tab is pointed at, so it restores
   *  there. Also renames the tab, since one "Database" per project is not a
   *  useful tab strip. */
  setTabDbConnection: (id: string, connectionId: string | undefined, name?: string) => void;
  /** Spawn a new terminal tab that runs an AI CLI (Claude Code / Codex /
   *  OpenCode) directly instead of the default shell. Anchors the new tab
   *  (and the file tree) at the user's home directory. `opts.args` runs the
   *  CLI with a subcommand; `opts.title` overrides the tab label. */
  launchAiCli: (
    cli: AiCliInfo,
    opts?: {
      args?: string[];
      title?: string;
      /** Start the agent's shell here instead of the file tree's root — used
       *  to drop each racing agent into its own git worktree. */
      cwd?: string;
    },
  ) => Promise<string>;
  /** Launch Wingman in one of its modes. `tui` opens the interactive TUI
   *  immediately; `pilot`/`headless` need an argument, so they open the
   *  Wingman prompt dialog (see `wingmanPrompt`) instead of launching now. */
  launchWingman: (mode: 'tui' | 'pilot' | 'headless') => Promise<void>;
  /** Resolve the open Wingman prompt with the user's goal/prompt text and
   *  launch the tab. Blank input cancels. */
  confirmWingmanPrompt: (input: string) => Promise<void>;
  /** Dismiss the Wingman prompt dialog without launching. */
  cancelWingmanPrompt: () => void;
  /** Open a new terminal tab anchored at the user's home directory.
   *  Resets the file-tree root to home first so the spawning PTY inherits
   *  it as CWD and both panes stay in sync. */
  newTerminal: (
    override?: Partial<Pick<Tab, 'title' | 'shellOverride' | 'profileId'>>,
  ) => Promise<string>;
  /** Open a terminal tab that runs `command` in a fresh shell (task runner).
   *  The command is typed into the PTY once the shell is ready, so the shell
   *  stays open with the output visible afterward. */
  runTask: (command: string, title?: string) => Promise<string>;
  /** Open a new preview tab. Optional `url` pre-fills the URL bar so deep-
   *  link callers (e.g. "preview this dev server") can navigate immediately. */
  openPreview: (url?: string) => string;
  /** Update the `previewUrl` of a preview tab. Triggers debounced persist. */
  setPreviewUrl: (id: string, url: string) => void;
  /** Open a new API Client tab. */
  openApiClient: () => string;
  /** Open a Claude Code window on `cwd` (default: the file tree's root). */
  /** Open an agent window: Claude Code, or an ACP agent when `opts.provider`
   *  is set. `opts.sessionId` reopens that conversation in it. */
  openClaudeCode: (
    cwd?: string | null,
    opts?: { provider?: string; title?: string; sessionId?: string | null },
  ) => string;
  /** Open (or focus) the GitHub tab. Only one is useful — it carries its own
   *  repo picker, so a second tab would just duplicate the same account. */
  openGitHub: () => string;
  /** Open (or focus) the Wingman pilot board tab. Only one is useful — the
   *  board is global, not per-project. */
  openWingmanBoard: () => string;
  /** Open (or focus) the Wingman review queue tab — agent-authored change
   *  sets across every card, ordered by what needs a decision. */
  openWingmanReview: () => string;
  /** Open (or focus) the Agent runs tab — isolated agent races, compared
   *  side by side, with a winner merged back. */
  openAgentRuns: () => string;
  /** Singleton agent usage dashboard (tokens and cost). Not persisted. */
  openUsageDashboard: () => string;
  /** Singleton view of the rules, skills and commands agents load. Not persisted. */
  openProjectMemory: () => string;
  /** Open a new SSH tab for `host`. The tab spawns an xterm and dials via
   *  the SSH store on mount. Sets `sshHostId` on the tab; `sshSessionId`
   *  is filled once the connect resolves. */
  openSshTab: (host: SshHost) => string;
  /** Record the live SSH session id against a tab. Transient — wiped on
   *  reload. */
  setTabSshSessionId: (tabId: string, sessionId: string | undefined) => void;
  /** Update the persisted JSON blob backing an API Client tab. Triggers
   *  the debounced persist subscriber. */
  setApiClientState: (id: string, state: string) => void;
  /** Focus a leaf. Mirrors the leaf's `activeTabId` into the global
   *  `activeTabId` for legacy consumers (FileTree paste, ChatPanel). */
  setFocusedPane: (paneId: string) => void;
  /** Split the leaf containing `fromTabId`. Duplicates the source tab into
   *  a new leaf next to it: editors → same `filePath` in a new tab, terminals
   *  → a new shell with the same `shellOverride`. The new tab becomes
   *  active in the new sub-leaf. */
  splitPane: (fromTabId: string, direction: 'horizontal' | 'vertical') => Promise<string>;
  /** Move `tabId` into `targetPaneId`, optionally before `beforeTabId`.
   *  Pure layout edit; the underlying React subtree stays mounted. */
  moveTabToPane: (tabId: string, targetPaneId: string, beforeTabId?: string | null) => void;
  /** Split `targetPaneId` on `side` and place `tabId` in the new sub-leaf.
   *  Used by the drag-drop edge-drop UX. */
  splitPaneWithTab: (
    targetPaneId: string,
    side: 'top' | 'bottom' | 'left' | 'right',
    tabId: string,
  ) => void;
  /** Persist the result of a resize-handle drag. Receives the split node's
   *  id and new sizes in child order. */
  setSplitSizes: (splitId: string, sizes: number[]) => void;
  /** Toggle grid-style maximize for a leaf: fills the area, hiding siblings. */
  toggleMaximizePane: (paneId: string) => void;
  /** One-time load from SQLite at app startup. Idempotent. */
  hydrate: () => Promise<void>;
}

const LEGACY_LS_KEY = 'arc-workspace';
const DEBOUNCE_MS = 250;

/** A single default tab — used when neither SQLite nor localStorage has any. */
const DEFAULT_WORKSPACE_ID = 'ws-1';
// A fresh install starts in Tabs. Saved workspaces with no mode still read as
// tiling (see `layoutModeOf`), so existing users keep the layout they had.
const DEFAULT_WORKSPACE: WorkspaceMeta = { id: DEFAULT_WORKSPACE_ID, name: 'Workspace 1', mode: 'standard' };
const DEFAULT_TAB: Tab = {
  id: 'term-1',
  title: 'shell',
  kind: 'terminal',
  workspaceId: DEFAULT_WORKSPACE_ID,
};

let workspaceIdCounter = 0;
function newWorkspaceId(): string {
  workspaceIdCounter += 1;
  return `ws-${Date.now()}-${workspaceIdCounter}`;
}

// ─── Pure layout helpers ─────────────────────────────────────────────────
//
// Kept pure (no Zustand access) so they're trivially unit-testable and we
// can use them from both the store reducer and ad-hoc UI logic.

let paneIdCounter = 0;
/** Generate a stable but unique pane id. The counter is a fallback for
 *  environments without `crypto.randomUUID()` (older test runners). */
function newPaneId(prefix = 'pane'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  paneIdCounter += 1;
  return `${prefix}-${Date.now()}-${paneIdCounter}`;
}

/** Build a single-leaf layout containing `tabIds` with `activeTabId` selected.
 *  Used for fresh installs and as the synthesized layout when SQLite has tabs
 *  but no `pane_layout` JSON yet. */
export function singleLeafLayout(tabIds: string[], activeTabId: string | null): PaneLeaf {
  return {
    kind: 'leaf',
    id: newPaneId('leaf'),
    tabIds: [...tabIds],
    activeTabId,
  };
}

/** Total number of tab ids referenced across all leaves. */
export function countLayoutTabs(node: PaneNode): number {
  return allLeaves(node).reduce((n, l) => n + l.tabIds.length, 0);
}

/** Restore a workspace's layout from a stashed entry, or seed a fresh one from
 *  its tabs when there's no valid stash (e.g. after a reload, where only the
 *  active workspace's layout is persisted).
 *
 *  The seed has to respect `mode`: a tiling workspace rebuilt as a single leaf
 *  would render the one-tab `PaneHeader` over a pane holding every tab, leaving
 *  all but the active one unreachable. */
function restoreWorkspaceLayout(
  stashed: { layout: PaneNode; focusedPaneId: string } | undefined,
  wsTabs: Tab[],
  mode: LayoutMode = 'tiling',
): { layout: PaneNode; focusedPaneId: string; activeTabId: string | null } {
  if (
    stashed &&
    layoutCoversTabs(stashed.layout, wsTabs) &&
    countLayoutTabs(stashed.layout) === wsTabs.length
  ) {
    const focused = findLeaf(stashed.layout, stashed.focusedPaneId) ?? allLeaves(stashed.layout)[0]!;
    return {
      layout: stashed.layout,
      focusedPaneId: focused.id,
      activeTabId: focused.activeTabId ?? wsTabs[0]?.id ?? null,
    };
  }
  const ids = wsTabs.map((t) => t.id);
  const activeTabId = wsTabs[0]?.id ?? null;
  const seed = mode === 'tiling' ? tileAll(ids, activeTabId) : singleLeafLayout(ids, activeTabId);
  const focused = (activeTabId ? findLeafContaining(seed, activeTabId) : null) ?? allLeaves(seed)[0]!;
  return { layout: seed, focusedPaneId: focused.id, activeTabId };
}

/** The layout mode of workspace `id`. An absent `mode` reads as `tiling`, so
 *  sessions saved before the setting existed keep their behaviour. */
export function layoutModeOf(workspaces: WorkspaceMeta[], id: string): LayoutMode {
  return workspaces.find((w) => w.id === id)?.mode ?? 'tiling';
}

/** Every tab id in the tree, in pane order (depth-first, left/top first), so a
 *  flattened tab strip reads the way the panes did. */
export function flattenTabIds(node: PaneNode): string[] {
  return allLeaves(node).flatMap((l) => l.tabIds);
}

/** Fold `tabIds` into a tiled tree — one tab per pane, alternating split
 *  direction. Used when switching to tiling with no usable stash (a fresh
 *  session, or tabs opened/closed since the tree was parked).
 *
 *  A single leaf is NOT an acceptable fallback here: tiling mode renders the
 *  single-tab `PaneHeader`, so N tabs sharing one pane would leave N-1 of them
 *  unreachable.
 *
 *  ponytail: alternating direction, not true dwindle — `dwindleSide` reads live
 *  pane rects and none exist for a tree that hasn't rendered yet. Measure after
 *  mount if the proportions ever look wrong. */
export function tileAll(tabIds: string[], activeTabId: string | null): PaneNode {
  const first = tabIds[0] ?? null;
  let tree: PaneNode = singleLeafLayout(first ? [first] : [], first);
  for (let i = 1; i < tabIds.length; i++) {
    // Split the leaf holding the tab we placed last, so the tree dwindles
    // into the most recent pane rather than repeatedly halving the first.
    const target = findLeafContaining(tree, tabIds[i - 1]!);
    if (!target) break;
    tree = splitLeafForTab(tree, target.id, i % 2 === 1 ? 'right' : 'bottom', tabIds[i]!);
  }
  const active = activeTabId && tabIds.includes(activeTabId) ? activeTabId : first;
  const leaf = active ? findLeafContaining(tree, active) : null;
  return leaf ? setLeafActiveTab(tree, leaf.id, active!) : tree;
}

/** Depth-first search for a leaf with the given id. */
export function findLeaf(node: PaneNode, paneId: string): PaneLeaf | null {
  if (node.kind === 'leaf') return node.id === paneId ? node : null;
  for (const child of node.children) {
    const hit = findLeaf(child, paneId);
    if (hit) return hit;
  }
  return null;
}

/** Depth-first search for the leaf that owns a given tab id. */
export function findLeafContaining(node: PaneNode, tabId: string): PaneLeaf | null {
  if (node.kind === 'leaf') return node.tabIds.includes(tabId) ? node : null;
  for (const child of node.children) {
    const hit = findLeafContaining(child, tabId);
    if (hit) return hit;
  }
  return null;
}

/** Collect every leaf in the tree in DFS order. Useful for iteration. */
export function allLeaves(node: PaneNode): PaneLeaf[] {
  if (node.kind === 'leaf') return [node];
  const out: PaneLeaf[] = [];
  for (const child of node.children) out.push(...allLeaves(child));
  return out;
}

/**
 * Walk the tree and produce a layout with `removedTabIds` removed from every
 * leaf's `tabIds`. Any leaf left empty is dropped from its parent split. A
 * split that's left with one child is replaced by that child (collapsed).
 * Returns the new root; if the entire tree would be empty, returns null —
 * the caller must handle that case by re-seeding a default leaf.
 */
export function pruneLayout(node: PaneNode, removedTabIds: Set<string>): PaneNode | null {
  if (node.kind === 'leaf') {
    const tabIds = node.tabIds.filter((id) => !removedTabIds.has(id));
    if (tabIds.length === 0) return null;
    const activeTabId =
      node.activeTabId && tabIds.includes(node.activeTabId) ? node.activeTabId : tabIds[0]!;
    if (tabIds.length === node.tabIds.length && activeTabId === node.activeTabId) return node;
    return { kind: 'leaf', id: node.id, tabIds, activeTabId };
  }
  const newChildren: PaneNode[] = [];
  const newSizes: number[] = [];
  for (let i = 0; i < node.children.length; i++) {
    const child = pruneLayout(node.children[i]!, removedTabIds);
    if (child) {
      newChildren.push(child);
      newSizes.push(node.sizes[i] ?? 50);
    }
  }
  if (newChildren.length === 0) return null;
  if (newChildren.length === 1) return newChildren[0]!;
  // Re-normalize sizes so they sum to ~100 after a child drop.
  const total = newSizes.reduce((s, n) => s + n, 0) || 100;
  const normalized = newSizes.map((n) => (n / total) * 100);
  return { kind: 'split', id: node.id, direction: node.direction, children: newChildren, sizes: normalized };
}

/** Append `tabId` to `paneId`'s `tabIds` and make it active. No-op if the
 *  pane doesn't exist (caller should re-seed in that case). */
export function appendTabToLeaf(node: PaneNode, paneId: string, tabId: string): PaneNode {
  if (node.kind === 'leaf') {
    if (node.id !== paneId) return node;
    if (node.tabIds.includes(tabId)) return { ...node, activeTabId: tabId };
    return { ...node, tabIds: [...node.tabIds, tabId], activeTabId: tabId };
  }
  return {
    ...node,
    children: node.children.map((c) => appendTabToLeaf(c, paneId, tabId)),
  };
}

/** Floating: make `tabId` active AND move it to the head of its leaf, so
 *  `tabIds` stays most-recent-first and closing the main window falls back to
 *  the top of the stack (`pruneLayout` picks `tabIds[0]`). */
export function promoteTabInLeaf(node: PaneNode, paneId: string, tabId: string): PaneNode {
  if (node.kind === 'leaf') {
    if (node.id !== paneId || !node.tabIds.includes(tabId)) return node;
    return { ...node, tabIds: [tabId, ...node.tabIds.filter((t) => t !== tabId)], activeTabId: tabId };
  }
  return { ...node, children: node.children.map((c) => promoteTabInLeaf(c, paneId, tabId)) };
}

/** Put `tabId` into `layout` the way the workspace's mode opens a new tab.
 *  It lands in the focused leaf, so a file opened while a split pane is
 *  focused stays next to what you're looking at.
 *
 *  Tiling: an empty leaf takes the tab directly; an occupied one splits along
 *  its longer side (dwindle). Standard: the tab joins the focused strip.
 *  Floating: same, and it becomes the main window. Manual splits still work
 *  in tiling and standard either way. */
function placeTab(
  layout: PaneNode,
  focusedPaneId: string,
  tabId: string,
  mode: LayoutMode,
): { layout: PaneNode; focusedPaneId: string } {
  const leaf = findLeaf(layout, focusedPaneId);
  if (!leaf) {
    // Shouldn't happen post-hydrate, but be defensive: re-seed.
    const reseeded = singleLeafLayout([tabId], tabId);
    return { layout: reseeded, focusedPaneId: reseeded.id };
  }
  if (leaf.tabIds.length === 0 || mode !== 'tiling') {
    const appended = appendTabToLeaf(layout, leaf.id, tabId);
    return {
      layout: mode === 'floating' ? promoteTabInLeaf(appended, leaf.id, tabId) : appended,
      focusedPaneId: leaf.id,
    };
  }
  const split = splitLeafForTab(layout, leaf.id, dwindleSide(leaf.id), tabId);
  return { layout: split, focusedPaneId: findLeafContaining(split, tabId)?.id ?? leaf.id };
}

/** Set the active tab inside a specific leaf. */
export function setLeafActiveTab(node: PaneNode, paneId: string, tabId: string): PaneNode {
  if (node.kind === 'leaf') {
    if (node.id !== paneId) return node;
    if (!node.tabIds.includes(tabId)) return node;
    return { ...node, activeTabId: tabId };
  }
  return { ...node, children: node.children.map((c) => setLeafActiveTab(c, paneId, tabId)) };
}

// ─── Tab-group helpers ───────────────────────────────────────────────────

function newGroupId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `grp-${crypto.randomUUID()}`;
  }
  return `grp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

/** Build a fast tabId → groupId lookup from the flat tab list. */
function groupOfMap(tabs: Tab[]): (id: string) => string | undefined {
  const m = new Map(tabs.map((t) => [t.id, t.groupId]));
  return (id) => m.get(id);
}

/**
 * Reorder a leaf's tabIds so every group's members are contiguous, anchoring
 * each group's run at the position of its earliest member. Free (ungrouped)
 * tabs keep their slots. Stable — feeding an already-normalized order back in
 * is a no-op. This is what keeps a group from visually fragmenting after an
 * add/remove.
 */
export function normalizeLeafOrder(tabIds: string[], groupOf: (id: string) => string | undefined): string[] {
  const result: string[] = [];
  const placed = new Set<string>();
  for (const id of tabIds) {
    const g = groupOf(id);
    if (!g) {
      result.push(id);
      continue;
    }
    if (placed.has(g)) continue; // its run was already emitted on first sight
    placed.add(g);
    for (const id2 of tabIds) if (groupOf(id2) === g) result.push(id2);
  }
  return result;
}

/** Replace a leaf's `tabIds` with `order` (same membership, new sequence). */
export function reorderLeafTabs(node: PaneNode, paneId: string, order: string[]): PaneNode {
  if (node.kind === 'leaf') {
    if (node.id !== paneId) return node;
    return { ...node, tabIds: order };
  }
  return { ...node, children: node.children.map((c) => reorderLeafTabs(c, paneId, order)) };
}

/** Drop any group that no longer has at least one member among `tabs`. */
export function pruneEmptyGroups(groups: TabGroup[], tabs: Tab[]): TabGroup[] {
  const live = new Set(tabs.map((t) => t.groupId).filter(Boolean) as string[]);
  if (groups.every((g) => live.has(g.id))) return groups;
  return groups.filter((g) => live.has(g.id));
}

/** Replace `splitId`'s `sizes` with `sizes`. Used after a resize-handle
 *  drag so the new pane ratios survive across restarts. */
export function updateSplitSizes(node: PaneNode, splitId: string, sizes: number[]): PaneNode {
  if (node.kind === 'leaf') return node;
  if (node.id === splitId) {
    // Defensive: if the caller passed the wrong number of sizes, leave the
    // node untouched rather than corrupting the tree.
    if (sizes.length !== node.children.length) return node;
    // Skip the update if the sizes haven't moved meaningfully — avoids a
    // persistence write per pointer-move from `react-resizable-panels`.
    let changed = false;
    for (let i = 0; i < sizes.length; i++) {
      if (Math.abs(sizes[i]! - (node.sizes[i] ?? 0)) > 0.01) {
        changed = true;
        break;
      }
    }
    if (!changed) return node;
    return { ...node, sizes: [...sizes] };
  }
  return {
    ...node,
    children: node.children.map((c) => updateSplitSizes(c, splitId, sizes)),
  };
}

/** Insert a tab into a leaf at a specific position. Pulls from any other
 *  leaf that already had it (move semantics). */
export function insertTabIntoLeaf(
  node: PaneNode,
  paneId: string,
  tabId: string,
  beforeTabId: string | null,
): PaneNode {
  if (node.kind === 'leaf') {
    if (node.id === paneId) {
      const without = node.tabIds.filter((id) => id !== tabId);
      const idx = beforeTabId ? without.indexOf(beforeTabId) : -1;
      const tabIds = idx >= 0 ? [...without.slice(0, idx), tabId, ...without.slice(idx)] : [...without, tabId];
      return { ...node, tabIds, activeTabId: tabId };
    }
    // Drop the tab from this leaf if it's a foreign holder.
    if (node.tabIds.includes(tabId)) {
      const tabIds = node.tabIds.filter((id) => id !== tabId);
      const activeTabId =
        node.activeTabId === tabId ? (tabIds[0] ?? null) : node.activeTabId;
      return { ...node, tabIds, activeTabId };
    }
    return node;
  }
  return {
    ...node,
    children: node.children.map((c) => insertTabIntoLeaf(c, paneId, tabId, beforeTabId)),
  };
}

/** Replace the leaf with `targetPaneId` with a split node containing the
 *  original leaf (with `tabId` removed if it was there) and a new leaf
 *  holding only `tabId`. `side` decides direction + which child the new
 *  leaf becomes — `right`/`bottom` → new leaf is second; `left`/`top` →
 *  new leaf is first. */
export function splitLeafForTab(
  node: PaneNode,
  targetPaneId: string,
  side: 'top' | 'bottom' | 'left' | 'right',
  tabId: string,
): PaneNode {
  if (node.kind === 'leaf') {
    if (node.id !== targetPaneId) {
      // Strip the tab from a foreign holder so it only lives in the new leaf.
      if (node.tabIds.includes(tabId)) {
        const tabIds = node.tabIds.filter((id) => id !== tabId);
        const activeTabId =
          node.activeTabId === tabId ? (tabIds[0] ?? null) : node.activeTabId;
        return { ...node, tabIds, activeTabId };
      }
      return node;
    }
    // Target leaf — split it.
    const tabIds = node.tabIds.filter((id) => id !== tabId);
    const activeTabId =
      node.activeTabId === tabId ? (tabIds[0] ?? null) : node.activeTabId;
    const sourceLeaf: PaneLeaf = { ...node, tabIds, activeTabId };
    const newLeaf: PaneLeaf = {
      kind: 'leaf',
      id: newPaneId('leaf'),
      tabIds: [tabId],
      activeTabId: tabId,
    };
    const direction = side === 'left' || side === 'right' ? 'horizontal' : 'vertical';
    const newFirst = side === 'left' || side === 'top';
    const children: PaneNode[] = newFirst ? [newLeaf, sourceLeaf] : [sourceLeaf, newLeaf];
    return {
      kind: 'split',
      id: newPaneId('split'),
      direction,
      children,
      sizes: [50, 50],
    };
  }
  return {
    ...node,
    children: node.children.map((c) => splitLeafForTab(c, targetPaneId, side, tabId)),
  };
}

// ─── Reopen closed tab ─────────────────────────────────────────────────────

const MAX_CLOSED_TABS_PER_WORKSPACE = 10;

/** Strip the bits of a tab that only meant something while it was live — a
 *  dead `ptyId`, a one-off CLI launch's shell override, a cwd snapshot. A
 *  reopened tab always comes back "cold": same identity (profile, file
 *  path, host, ...) but no live process to reattach to, matching how a
 *  terminal tab already looks after a full app relaunch. */
function sanitizeForReopen(tab: Tab): Tab {
  const {
    ptyId: _ptyId,
    cwd: _cwd,
    launchCwd: _launchCwd,
    shellOverride: _shellOverride,
    shellArgs: _shellArgs,
    restoreCwd: _restoreCwd,
    agentCliId: _agentCliId,
    runCommand: _runCommand,
    sshSessionId: _sshSessionId,
    ...rest
  } = tab;
  return rest;
}

/** Appends a just-closed tab to the stack, capped per workspace so Chrome-style
 *  "reopen closed tab" doesn't grow unbounded across a long session. */
function pushClosedTab(closedTabs: Tab[], tab: Tab): Tab[] {
  const next = [...closedTabs, sanitizeForReopen(tab)];
  const ownWorkspace = next.filter((t) => t.workspaceId === tab.workspaceId);
  if (ownWorkspace.length <= MAX_CLOSED_TABS_PER_WORKSPACE) return next;
  const oldestId = ownWorkspace[0]!.id;
  return next.filter((t) => t.id !== oldestId);
}

// ─── Store ───────────────────────────────────────────────────────────────

/** Initial state used before hydrate. The single seed tab lives in a single
 *  seed leaf so the rest of the code never has to handle a null layout. */
function seedState(): Pick<WorkspaceState, 'tabs' | 'activeTabId' | 'layout' | 'focusedPaneId'> {
  const leaf = singleLeafLayout([DEFAULT_TAB.id], DEFAULT_TAB.id);
  return {
    tabs: [DEFAULT_TAB],
    activeTabId: DEFAULT_TAB.id,
    layout: leaf,
    focusedPaneId: leaf.id,
  };
}

export const useWorkspace = create<WorkspaceState>()((set, get) => ({
  ...seedState(),
  tabs: [],
  activeTabId: null,
  layoutStash: {},
  modeStash: {},
  maximizedPaneId: null,
  tabDirty: {},
  tabRunning: {},
  agentWaiting: {},
  agentExited: {},
  broadcastInput: false,
  closedTabs: [],
  tabGroups: [],
  workspaces: [DEFAULT_WORKSPACE],
  activeWorkspaceId: DEFAULT_WORKSPACE_ID,
  sessionId: null,
  hydrated: false,
  wingmanPrompt: null,
  addTab: (incoming) =>
    set((s) => {
      // Every new tab joins the active workspace unless it already declares one.
      const tab: Tab = { ...incoming, workspaceId: incoming.workspaceId ?? s.activeWorkspaceId };
      const placed = placeTab(
        s.layout,
        s.focusedPaneId,
        tab.id,
        layoutModeOf(s.workspaces, s.activeWorkspaceId),
      );
      return { tabs: [...s.tabs, tab], activeTabId: tab.id, ...placed };
    }),
  closeTab: (id) => {
    get().setAgentWaiting(id, null);
    get().setAgentExited(id, false);
    set((s) => {
      // Layout-aware close. Every tab is closable, the last one included:
      // closing the last tab in a *leaf* collapses the leaf (its sibling
      // expands to fill the parent split), and emptying the workspace leaves
      // an empty leaf, which `PaneTreeView` renders as the launcher. There is
      // nothing left to protect the user from by refusing.
      const closing = s.tabs.find((t) => t.id === id);
      const closedTabs = closing ? pushClosedTab(s.closedTabs, closing) : s.closedTabs;
      const remaining = s.tabs.filter((t) => t.id !== id);
      const pruned = pruneLayout(s.layout, new Set([id]));
      const { [id]: _omit, ...nextDirty } = s.tabDirty;
      if (!pruned) {
        // The active workspace's tree emptied — the ordinary outcome of closing
        // its last tab. Reseed from whatever that workspace still holds, which
        // is normally nothing: an empty result leaves an empty leaf, and
        // `PaneTreeView` renders the launcher for it. Routed through
        // `restoreWorkspaceLayout` so a tiling workspace that somehow still has
        // tabs comes back tiled rather than stacked into one unreachable pane.
        const activeRemaining = remaining.filter((t) => t.workspaceId === s.activeWorkspaceId);
        const fresh = restoreWorkspaceLayout(
          undefined,
          activeRemaining,
          layoutModeOf(s.workspaces, s.activeWorkspaceId),
        );
        return {
          tabs: remaining,
          activeTabId: fresh.activeTabId,
          layout: fresh.layout,
          focusedPaneId: fresh.focusedPaneId,
          tabDirty: nextDirty,
          tabGroups: pruneEmptyGroups(s.tabGroups, remaining),
          closedTabs,
        };
      }
      const focusedExists = !!findLeaf(pruned, s.focusedPaneId);
      const newFocusedPaneId = focusedExists ? s.focusedPaneId : allLeaves(pruned)[0]!.id;
      const newFocusedLeaf = findLeaf(pruned, newFocusedPaneId)!;
      return {
        tabs: remaining,
        // Mirror the focused leaf's active tab into the global activeTabId so
        // legacy consumers (FileTree paste, ChatPanel) keep working.
        activeTabId: newFocusedLeaf.activeTabId,
        layout: pruned,
        focusedPaneId: newFocusedPaneId,
        tabDirty: nextDirty,
        // A group that just lost its last member disappears with it.
        tabGroups: pruneEmptyGroups(s.tabGroups, remaining),
        closedTabs,
      };
    });
  },
  reopenClosedTab: () => {
    const s = get();
    let idx = -1;
    for (let i = s.closedTabs.length - 1; i >= 0; i--) {
      if (s.closedTabs[i]!.workspaceId === s.activeWorkspaceId) {
        idx = i;
        break;
      }
    }
    if (idx === -1) return; // nothing closed in this workspace — no-op
    const tab = s.closedTabs[idx]!;
    set((st) => ({ closedTabs: st.closedTabs.filter((_, i) => i !== idx) }));
    get().addTab(tab);
  },
  setActive: (id) =>
    set((s) => {
      const owningLeaf = findLeafContaining(s.layout, id);
      if (!owningLeaf) return { activeTabId: id };
      const floating = layoutModeOf(s.workspaces, s.activeWorkspaceId) === 'floating';
      return {
        activeTabId: id,
        layout: (floating ? promoteTabInLeaf : setLeafActiveTab)(s.layout, owningLeaf.id, id),
        focusedPaneId: owningLeaf.id,
      };
    }),
  renameTab: (id, title) =>
    set((s) => ({
      tabs: s.tabs.map((t) => (t.id === id ? { ...t, title } : t)),
    })),
  groupTabs: (tabIds, opts) => {
    const id = newGroupId();
    set((s) => {
      const anchor = tabIds[0];
      if (!anchor) return s;
      const leaf = findLeafContaining(s.layout, anchor);
      if (!leaf) return s;
      // Only tabs that actually live in the anchor's leaf can join — a group
      // never spans leaves.
      const members = new Set(tabIds.filter((tid) => leaf.tabIds.includes(tid)));
      if (members.size === 0) return s;
      const group: TabGroup = {
        id,
        name: opts?.name ?? '',
        color: opts?.color ?? nextGroupColor(s.tabGroups.map((g) => g.color)),
        collapsed: false,
      };
      const tabs = s.tabs.map((t) => (members.has(t.id) ? { ...t, groupId: id } : t));
      const order = normalizeLeafOrder(leaf.tabIds, groupOfMap(tabs));
      return {
        tabs,
        tabGroups: [...s.tabGroups, group],
        layout: reorderLeafTabs(s.layout, leaf.id, order),
      };
    });
    return id;
  },
  addTabToGroup: (tabId, groupId) =>
    set((s) => {
      const group = s.tabGroups.find((g) => g.id === groupId);
      if (!group) return s;
      const tabLeaf = findLeafContaining(s.layout, tabId);
      const member = s.tabs.find((t) => t.groupId === groupId);
      const groupLeaf = member ? findLeafContaining(s.layout, member.id) : tabLeaf;
      // Cross-leaf joins are disallowed — the UI only surfaces same-leaf
      // groups, but guard anyway so a stale action can't fragment a group.
      if (!tabLeaf || !groupLeaf || tabLeaf.id !== groupLeaf.id) return s;
      const tabs = s.tabs.map((t) => (t.id === tabId ? { ...t, groupId } : t));
      const order = normalizeLeafOrder(tabLeaf.tabIds, groupOfMap(tabs));
      return { tabs, layout: reorderLeafTabs(s.layout, tabLeaf.id, order) };
    }),
  removeTabFromGroup: (tabId) =>
    set((s) => {
      const tab = s.tabs.find((t) => t.id === tabId);
      if (!tab || !tab.groupId) return s;
      const leaf = findLeafContaining(s.layout, tabId);
      const tabs = s.tabs.map((t) => (t.id === tabId ? { ...t, groupId: undefined } : t));
      const layout = leaf
        ? reorderLeafTabs(s.layout, leaf.id, normalizeLeafOrder(leaf.tabIds, groupOfMap(tabs)))
        : s.layout;
      return { tabs, layout, tabGroups: pruneEmptyGroups(s.tabGroups, tabs) };
    }),
  renameGroup: (groupId, name) =>
    set((s) => ({
      tabGroups: s.tabGroups.map((g) => (g.id === groupId ? { ...g, name } : g)),
    })),
  setGroupColor: (groupId, color) =>
    set((s) => ({
      tabGroups: s.tabGroups.map((g) => (g.id === groupId ? { ...g, color } : g)),
    })),
  toggleGroupCollapsed: (groupId) =>
    set((s) => {
      const group = s.tabGroups.find((g) => g.id === groupId);
      if (!group) return s;
      const collapsing = !group.collapsed;
      let activeTabId = s.activeTabId;
      let layout = s.layout;
      if (collapsing && activeTabId) {
        const active = s.tabs.find((t) => t.id === activeTabId);
        if (active?.groupId === groupId) {
          // Active tab is about to be hidden — hand focus to the nearest tab
          // outside the group in the same leaf (Chrome's behaviour).
          const leaf = findLeafContaining(s.layout, activeTabId);
          const outside = leaf?.tabIds.find(
            (tid) => s.tabs.find((t) => t.id === tid)?.groupId !== groupId,
          );
          if (outside && leaf) {
            activeTabId = outside;
            layout = setLeafActiveTab(s.layout, leaf.id, outside);
          }
          // No tab outside the group → leave focus put; the collapsed chip
          // renders as active so the user can still see what's selected.
        }
      }
      return {
        tabGroups: s.tabGroups.map((g) => (g.id === groupId ? { ...g, collapsed: collapsing } : g)),
        activeTabId,
        layout,
      };
    }),
  ungroupGroup: (groupId) =>
    set((s) => {
      if (!s.tabGroups.some((g) => g.id === groupId)) return s;
      const tabs = s.tabs.map((t) => (t.groupId === groupId ? { ...t, groupId: undefined } : t));
      return { tabs, tabGroups: s.tabGroups.filter((g) => g.id !== groupId) };
    }),
  closeGroup: (groupId) =>
    set((s) => {
      const memberIds = s.tabs.filter((t) => t.groupId === groupId).map((t) => t.id);
      if (memberIds.length === 0) {
        return { tabGroups: s.tabGroups.filter((g) => g.id !== groupId) };
      }
      const remaining = s.tabs.filter((t) => t.groupId !== groupId);
      // Closing the group would leave the workspace empty — fall back to
      // ungrouping so the last tabs survive (matches the closeTab guard).
      if (remaining.length === 0) {
        return {
          tabs: s.tabs.map((t) => (t.groupId === groupId ? { ...t, groupId: undefined } : t)),
          tabGroups: s.tabGroups.filter((g) => g.id !== groupId),
        };
      }
      const removed = new Set(memberIds);
      const pruned = pruneLayout(s.layout, removed) ?? singleLeafLayout(
        remaining.map((t) => t.id),
        remaining[0]?.id ?? null,
      );
      const nextDirty = { ...s.tabDirty };
      for (const id of memberIds) delete nextDirty[id];
      const focusedExists = !!findLeaf(pruned, s.focusedPaneId);
      const focusedPaneId = focusedExists ? s.focusedPaneId : allLeaves(pruned)[0]!.id;
      const focusedLeaf = findLeaf(pruned, focusedPaneId)!;
      return {
        tabs: remaining,
        tabGroups: s.tabGroups.filter((g) => g.id !== groupId),
        layout: pruned,
        focusedPaneId,
        activeTabId: focusedLeaf.activeTabId,
        tabDirty: nextDirty,
      };
    }),
  setTabPtyId: (id, ptyId) =>
    set((s) => ({
      tabs: s.tabs.map((t) => (t.id === id ? { ...t, ptyId } : t)),
    })),
  setTabCwd: (id, cwd) =>
    set((s) => {
      const tab = s.tabs.find((t) => t.id === id);
      if (!tab || tab.cwd === cwd) return s; // no-op — avoids churn on repeat OSC 7
      return { tabs: s.tabs.map((t) => (t.id === id ? { ...t, cwd } : t)) };
    }),
  setTabAgentLaunch: (id, patch) =>
    set((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) })),
  setAgentWaiting: (id, reason) =>
    set((s) => {
      if (reason === null) {
        if (!s.agentWaiting[id]) return s; // no-op — called on every keystroke
        const next = { ...s.agentWaiting };
        delete next[id];
        return { agentWaiting: next };
      }
      return { agentWaiting: { ...s.agentWaiting, [id]: { reason, at: Date.now() } } };
    }),
  setAgentExited: (id, exited) =>
    set((s) => {
      if (exited) return { agentExited: { ...s.agentExited, [id]: Date.now() } };
      if (!(id in s.agentExited)) return s;
      const next = { ...s.agentExited };
      delete next[id];
      return { agentExited: next };
    }),
  toggleBroadcastInput: () => set((s) => ({ broadcastInput: !s.broadcastInput })),

  // ─── Workspaces ─────────────────────────────────────────────────────────
  createWorkspace: (name) => {
    const id = newWorkspaceId();
    const s = get();
    const finalName = name?.trim() || `Workspace ${s.workspaces.length + 1}`;
    const color = nextGroupColor(
      s.workspaces.map((w) => w.color).filter(Boolean) as TabGroupColorId[],
    );
    // Park the current workspace's layout, then switch to a fresh empty leaf.
    // The leaf stays empty on purpose: `PaneTreeView` renders `EmptyWorkspace`
    // for a tabless workspace, so a new one opens on the launcher and the user
    // picks what it is for. Seeding a shell here decided that for them, and
    // dragged the file tree to the home directory as a side effect of
    // `newTerminal` — picking Terminal from the launcher still does both.
    const empty = singleLeafLayout([], null);
    // Stamp the mode explicitly rather than leaving it undefined: undefined
    // means tiling, so a user whose default is `standard` would otherwise get
    // a tiled workspace every time.
    const mode = useSettings.getState().defaultLayoutMode;
    set({
      workspaces: [...s.workspaces, { id, name: finalName, color, mode }],
      activeWorkspaceId: id,
      layoutStash: {
        ...s.layoutStash,
        [s.activeWorkspaceId]: { layout: s.layout, focusedPaneId: s.focusedPaneId },
      },
      layout: empty,
      focusedPaneId: empty.id,
      activeTabId: null,
    });
    return id;
  },

  renameWorkspace: (id, name) =>
    set((s) => {
      const trimmed = name.trim();
      if (!trimmed) return s;
      return { workspaces: s.workspaces.map((w) => (w.id === id ? { ...w, name: trimmed } : w)) };
    }),

  setWorkspaceIcon: (id, patch) =>
    set((s) => ({
      workspaces: s.workspaces.map((w) => (w.id === id ? { ...w, ...patch } : w)),
    })),

  deleteWorkspace: (id) => {
    const s = get();
    if (s.workspaces.length <= 1) return; // always keep at least one workspace
    const removedTabIds = new Set(
      s.tabs.filter((t) => t.workspaceId === id).map((t) => t.id),
    );
    // Removing the tabs from the list unmounts their Terminal components, whose
    // cleanup kills the PTY — no explicit kill needed here.
    const remaining = s.tabs.filter((t) => !removedTabIds.has(t.id));
    const workspaces = s.workspaces.filter((w) => w.id !== id);
    const nextDirty = { ...s.tabDirty };
    for (const tid of removedTabIds) delete nextDirty[tid];
    const stash = { ...s.layoutStash };
    delete stash[id];

    if (s.activeWorkspaceId !== id) {
      // Deleting a background workspace: the active layout is untouched (none
      // of its tabs live there).
      set({
        tabs: remaining,
        workspaces,
        layoutStash: stash,
        tabDirty: nextDirty,
        tabGroups: pruneEmptyGroups(s.tabGroups, remaining),
      });
      return;
    }

    // Deleting the active workspace: activate another and restore its layout.
    const activeWorkspaceId = workspaces[0]!.id;
    const targetTabs = remaining.filter((t) => t.workspaceId === activeWorkspaceId);
    const restored = restoreWorkspaceLayout(
      stash[activeWorkspaceId],
      targetTabs,
      layoutModeOf(workspaces, activeWorkspaceId),
    );
    delete stash[activeWorkspaceId];
    set({
      tabs: remaining,
      workspaces,
      activeWorkspaceId,
      layout: restored.layout,
      focusedPaneId: restored.focusedPaneId,
      activeTabId: restored.activeTabId,
      layoutStash: stash,
      tabDirty: nextDirty,
      tabGroups: pruneEmptyGroups(s.tabGroups, remaining),
    });
    // Landing on a tabless workspace is a normal state now that a new one
    // starts empty, and it shows the launcher rather than nothing — so this no
    // longer seeds a shell either. Doing so would have the delete decide what
    // the surviving workspace is for.
  },

  switchWorkspace: (id) =>
    set((s) => {
      if (id === s.activeWorkspaceId || !s.workspaces.some((w) => w.id === id)) return s;
      // Park the current layout; restore the target's (or reseed from its tabs).
      const stash = {
        ...s.layoutStash,
        [s.activeWorkspaceId]: { layout: s.layout, focusedPaneId: s.focusedPaneId },
      };
      const targetTabs = s.tabs.filter((t) => t.workspaceId === id);
      const restored = restoreWorkspaceLayout(stash[id], targetTabs, layoutModeOf(s.workspaces, id));
      delete stash[id];
      return {
        activeWorkspaceId: id,
        layout: restored.layout,
        focusedPaneId: restored.focusedPaneId,
        activeTabId: restored.activeTabId ?? s.activeTabId,
        layoutStash: stash,
        maximizedPaneId: null,
      };
    }),

  setLayoutMode: (mode) =>
    set((s) => {
      const from = layoutModeOf(s.workspaces, s.activeWorkspaceId);
      if (from === mode) return s;
      const wsId = s.activeWorkspaceId;
      const wsTabs = s.tabs.filter((t) => t.workspaceId === wsId);
      // Park the tree we're leaving under its own mode so a round trip is
      // non-destructive in both directions.
      const modeStash = { ...s.modeStash, [`${wsId}:${from}`]: s.layout };

      // A parked tree is only usable if it still describes exactly this
      // workspace's tabs — same test `restoreWorkspaceLayout` applies.
      const parked = modeStash[`${wsId}:${mode}`];
      const usable =
        parked && layoutCoversTabs(parked, wsTabs) && countLayoutTabs(parked) === wsTabs.length
          ? parked
          : null;

      const tabIds = flattenTabIds(s.layout);
      let layout =
        usable ??
        (mode === 'tiling' ? tileAll(tabIds, s.activeTabId) : singleLeafLayout(tabIds, s.activeTabId));
      // Floating: whatever you were looking at stays the main window.
      const activeLeaf = s.activeTabId ? findLeafContaining(layout, s.activeTabId) : null;
      if (mode === 'floating' && activeLeaf) layout = promoteTabInLeaf(layout, activeLeaf.id, s.activeTabId!);

      const focusedLeaf =
        (s.activeTabId ? findLeafContaining(layout, s.activeTabId) : null) ?? allLeaves(layout)[0]!;
      return {
        workspaces: s.workspaces.map((w) => (w.id === wsId ? { ...w, mode } : w)),
        layout,
        focusedPaneId: focusedLeaf.id,
        activeTabId: focusedLeaf.activeTabId ?? s.activeTabId,
        modeStash,
        // The zoomed leaf almost certainly doesn't exist in the new tree.
        maximizedPaneId: null,
      };
    }),

  toggleLayoutMode: () => {
    const s = get();
    const i = LAYOUT_MODES.indexOf(layoutModeOf(s.workspaces, s.activeWorkspaceId));
    get().setLayoutMode(LAYOUT_MODES[(i + 1) % LAYOUT_MODES.length]!);
  },

  moveTabToWorkspace: (tabId, workspaceId) =>
    set((s) => {
      const tab = s.tabs.find((t) => t.id === tabId);
      if (!tab || tab.workspaceId === workspaceId || !s.workspaces.some((w) => w.id === workspaceId)) {
        return s;
      }
      const from = tab.workspaceId ?? s.activeWorkspaceId;
      // A group never spans workspaces, so the tab leaves its group behind.
      const tabs = s.tabs.map((t) =>
        t.id === tabId ? { ...t, workspaceId, groupId: undefined } : t,
      );

      // Park the tree we're leaving, then prune the tab out of its source's
      // parked tree. The source is usually the active workspace, but not after
      // "New workspace", which has already switched away from it.
      const stash = { ...s.layoutStash };
      if (s.activeWorkspaceId !== workspaceId) {
        stash[s.activeWorkspaceId] = { layout: s.layout, focusedPaneId: s.focusedPaneId };
      }
      const src = stash[from];
      if (src) {
        const pruned = pruneLayout(src.layout, new Set([tabId]));
        if (pruned) {
          const focus = findLeaf(pruned, src.focusedPaneId) ? src.focusedPaneId : allLeaves(pruned)[0]!.id;
          stash[from] = { layout: pruned, focusedPaneId: focus };
        } else {
          delete stash[from]; // emptied — reseeds from what's left on its next visit
        }
      }

      // Follow the tab: open the target on its own tree (kept, not rebuilt)
      // and place the tab the way that workspace's mode opens a new one.
      const base =
        s.activeWorkspaceId === workspaceId
          ? { layout: s.layout, focusedPaneId: s.focusedPaneId }
          : restoreWorkspaceLayout(
              stash[workspaceId],
              tabs.filter((t) => t.workspaceId === workspaceId && t.id !== tabId),
              layoutModeOf(s.workspaces, workspaceId),
            );
      delete stash[workspaceId];
      const placed = placeTab(base.layout, base.focusedPaneId, tabId, layoutModeOf(s.workspaces, workspaceId));
      return {
        tabs,
        activeWorkspaceId: workspaceId,
        ...placed,
        activeTabId: tabId,
        layoutStash: stash,
        maximizedPaneId: null,
        tabGroups: pruneEmptyGroups(s.tabGroups, tabs),
      };
    }),
  setTabDirty: (id, dirty) =>
    set((s) => {
      if (!!s.tabDirty[id] === dirty) return s; // no-op
      const next = { ...s.tabDirty };
      if (dirty) next[id] = true;
      else delete next[id];
      return { tabDirty: next };
    }),
  setTabRunning: (id, running) =>
    set((s) => {
      if (!!s.tabRunning[id] === running) return s; // no-op
      const next = { ...s.tabRunning };
      if (running) next[id] = true;
      else delete next[id];
      return { tabRunning: next };
    }),
  openFile: (path, title, opts) => {
    // Track for the new-tab splash's "recent files" column (Tier 1.2).
    useFiles.getState().pushRecentFile(path);
    if (!opts?.forceNew) {
      const existing = get().tabs.find((t) => t.kind === 'editor' && t.filePath === path);
      if (existing) {
        get().setActive(existing.id);
        // The editor is already mounted — register the reveal so its
        // subscriber applies the jump even without a remount.
        if (opts?.line !== undefined) useReveal.getState().request(existing.id, opts.line);
        return existing.id;
      }
    }
    const id = `edit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const tab: Tab = {
      id,
      title: title ?? basename(path),
      kind: 'editor',
      filePath: path,
    };
    get().addTab(tab);
    // New tab: the editor mounts shortly; its subscriber applies the reveal
    // once it reaches the `ready` state.
    if (opts?.line !== undefined) useReveal.getState().request(id, opts.line);
    return id;
  },
  openDiff: (absPath, root, scope) => {
    const existing = get().tabs.find(
      (t) => t.kind === 'diff' && t.filePath === absPath && t.diffScope === scope,
    );
    if (existing) {
      get().setActive(existing.id);
      return existing.id;
    }
    const id = `diff-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const tab: Tab = {
      id,
      title: basename(absPath),
      kind: 'diff',
      filePath: absPath,
      diffRoot: root,
      diffScope: scope,
    };
    get().addTab(tab);
    return id;
  },
  openCommitDiff: (absPath, root, commit) => {
    const existing = get().tabs.find(
      (t) => t.kind === 'diff' && t.filePath === absPath && t.diffCommit?.oid === commit.oid,
    );
    if (existing) {
      get().setActive(existing.id);
      return existing.id;
    }
    const id = `diff-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    get().addTab({
      id,
      title: `${basename(absPath)} @ ${commit.short}`,
      kind: 'diff',
      filePath: absPath,
      diffRoot: root,
      diffCommit: commit,
    });
    return id;
  },
  openMerge: (absPath, root) => {
    // One merge view per file — a second would let the two disagree about
    // which hunks are resolved and race each other on save.
    const existing = get().tabs.find((t) => t.kind === 'merge' && t.filePath === absPath);
    if (existing) {
      get().setActive(existing.id);
      return existing.id;
    }
    const id = `merge-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    get().addTab({
      id,
      title: basename(absPath),
      kind: 'merge',
      filePath: absPath,
      mergeRoot: root,
    });
    return id;
  },
  openScratch: async (ext = 'md') => {
    // A scratch buffer is a real file (see `arc_filesystem::scratch_file`),
    // which is what lets it reuse the whole editor — save, LSP, syntax,
    // session restore — instead of needing a tab kind of its own.
    if (!isTauri) return null;
    const path = await fsScratchFile(ext);
    return get().openFile(path, undefined, { forceNew: true });
  },
  openDbClient: (connectionId) => {
    const id = `db-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    get().addTab({ id, title: 'Database', kind: 'db', dbConnectionId: connectionId });
    return id;
  },
  launchAiCli: async (cli, opts) => {
    // Unlike `newTerminal`, an agent tab deliberately does *not* reset the
    // root to home: you launch a coding agent to work on the project you have
    // open, so it inherits that cwd. That is also what makes the Source
    // Control review baseline below mean anything.
    // Baseline (and checkpoint) the tree the agent will actually edit — for an
    // isolated run that is its worktree, not the workspace root.
    const root = opts?.cwd ?? useFiles.getState().root;
    void useAgentRun.getState().mark(root, cli.label);
    const id = `${cli.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const tab: Tab = {
      id,
      title: opts?.title ?? cli.label,
      kind: 'terminal',
      shellOverride: cli.path,
      shellArgs: opts?.args,
      launchCwd: opts?.cwd,
      agentCliId: cli.id,
    };
    get().addTab(tab);
    return id;
  },
  launchWingman: async (mode) => {
    let cli: AiCliInfo | undefined;
    try {
      cli = (await ptyListAiClis()).find((c) => c.id === 'wingman-cli');
    } catch (err) {
      console.error('[wingman] discover failed:', err);
      return;
    }
    if (!cli) {
      console.warn('[wingman] not detected on PATH');
      return;
    }
    if (mode === 'tui') {
      await get().launchAiCli(cli);
      return;
    }
    // pilot/headless both need a runtime argument — collect it via the dialog.
    set({ wingmanPrompt: { mode, cli } });
  },
  confirmWingmanPrompt: async (input) => {
    const prompt = get().wingmanPrompt;
    set({ wingmanPrompt: null });
    const text = input.trim();
    if (!prompt || !text) return;
    if (prompt.mode === 'pilot') {
      await get().launchAiCli(prompt.cli, {
        args: ['pilot', 'run', text],
        title: 'Wingman Pilot',
      });
    } else {
      await get().launchAiCli(prompt.cli, {
        args: ['--print', text],
        title: 'Wingman (headless)',
      });
    }
  },
  cancelWingmanPrompt: () => set({ wingmanPrompt: null }),
  newTerminal: async (override) => {
    await resetRootToHome();
    const id = `term-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const tab: Tab = {
      id,
      title: override?.title ?? 'shell',
      kind: 'terminal',
      shellOverride: override?.shellOverride,
      profileId: override?.profileId,
    };
    get().addTab(tab);
    return id;
  },
  runTask: async (command, title) => {
    await resetRootToHome();
    const id = `task-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const tab: Tab = {
      id,
      title: title ?? command,
      kind: 'terminal',
      runCommand: command,
    };
    get().addTab(tab);
    return id;
  },
  openPreview: (url) => {
    const id = `preview-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const tab: Tab = {
      id,
      title: 'Preview',
      kind: 'preview',
      previewUrl: url,
    };
    get().addTab(tab);
    return id;
  },
  setPreviewUrl: (id, url) =>
    set((s) => ({
      tabs: s.tabs.map((t) => (t.id === id ? { ...t, previewUrl: url } : t)),
    })),
  setTabDbConnection: (id, connectionId, name) =>
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id === id
          ? { ...t, dbConnectionId: connectionId, title: name ?? t.title }
          : t,
      ),
    })),
  openApiClient: () => {
    const id = `apiclient-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const tab: Tab = {
      id,
      title: 'API Client',
      kind: 'apiclient',
    };
    get().addTab(tab);
    return id;
  },
  openClaudeCode: (cwd, opts) => {
    const id = `claude-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const settings = useSettings.getState();
    // The window's state rides in the same opaque blob API Client tabs use;
    // `ClaudeWindow` owns its shape.
    const apiClientState = JSON.stringify({
      provider: opts?.provider,
      cwd: cwd ?? useFiles.getState().root,
      sessionId: opts?.sessionId ?? null,
      model: settings.claudeModel,
      permissionMode: settings.claudePermissionMode,
      sidebarHidden: false,
    });
    get().addTab({ id, title: opts?.title ?? 'Claude Code', kind: 'claude', apiClientState });
    return id;
  },
  openGitHub: () => {
    // Scoped to the signed-in account, not the workspace — a second tab would
    // show the same repos. Focus the existing one instead.
    const existing = get().tabs.find((t) => t.kind === 'github');
    if (existing) {
      get().setActive(existing.id);
      return existing.id;
    }
    const id = `github-${Date.now()}`;
    get().addTab({ id, title: 'GitHub', kind: 'github' });
    return id;
  },
  openWingmanReview: () => {
    // Like the board, the queue spans every project the daemon serves, so a
    // second tab would duplicate it.
    const existing = get().tabs.find((t) => t.kind === 'wingman-review');
    if (existing) {
      get().setActive(existing.id);
      return existing.id;
    }
    const id = `wingman-review-${Date.now()}`;
    get().addTab({ id, title: 'Review Queue', kind: 'wingman-review' });
    return id;
  },
  openAgentRuns: () => {
    // It lists every race in the open repo, so a second tab would duplicate it.
    const existing = get().tabs.find((t) => t.kind === 'agent-runs');
    if (existing) {
      get().setActive(existing.id);
      return existing.id;
    }
    const id = `agent-runs-${Date.now()}`;
    get().addTab({ id, title: 'Agent Runs', kind: 'agent-runs' });
    return id;
  },
  openUsageDashboard: () => {
    const existing = get().tabs.find((t) => t.kind === 'usage');
    if (existing) {
      get().setActive(existing.id);
      return existing.id;
    }
    const id = `usage-${Date.now()}`;
    get().addTab({ id, title: 'Usage', kind: 'usage' });
    return id;
  },
  openProjectMemory: () => {
    const existing = get().tabs.find((t) => t.kind === 'memory');
    if (existing) {
      get().setActive(existing.id);
      return existing.id;
    }
    const id = `memory-${Date.now()}`;
    get().addTab({ id, title: 'Project Memory', kind: 'memory' });
    return id;
  },
  openWingmanBoard: () => {
    // The board spans every project the daemon serves, so a second tab would
    // show identical content — focus the existing one instead.
    const existing = get().tabs.find((t) => t.kind === 'wingman-board');
    if (existing) {
      get().setActive(existing.id);
      return existing.id;
    }
    const id = `wingman-board-${Date.now()}`;
    get().addTab({ id, title: 'Pilot Board', kind: 'wingman-board' });
    return id;
  },
  setApiClientState: (id, stateJson) =>
    set((s) => ({
      tabs: s.tabs.map((t) => (t.id === id ? { ...t, apiClientState: stateJson } : t)),
    })),
  openSshTab: (host) => {
    // If an SSH tab for this host already exists, focus it instead of
    // spawning a second connection — matches the System Monitor pattern.
    const existing = get().tabs.find((t) => t.kind === 'ssh' && t.sshHostId === host.id);
    if (existing) {
      get().setActive(existing.id);
      return existing.id;
    }
    const id = `ssh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const tab: Tab = {
      id,
      title: host.name,
      kind: 'ssh',
      sshHostId: host.id,
    };
    get().addTab(tab);
    return id;
  },
  setTabSshSessionId: (tabId, sessionId) =>
    set((s) => ({
      tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, sshSessionId: sessionId } : t)),
    })),
  setFocusedPane: (paneId) =>
    set((s) => {
      const leaf = findLeaf(s.layout, paneId);
      if (!leaf) return s;
      return {
        focusedPaneId: paneId,
        activeTabId: leaf.activeTabId ?? s.activeTabId,
      };
    }),
  splitPane: async (fromTabId, direction) => {
    // Floating has no splits — one main window plus the stack.
    if (layoutModeOf(get().workspaces, get().activeWorkspaceId) === 'floating') return '';
    const source = get().tabs.find((t) => t.id === fromTabId);
    if (!source) return '';
    const sourceLeaf = findLeafContaining(get().layout, fromTabId);
    if (!sourceLeaf) return '';
    // Build the duplicate tab. For editors we open the same file in a new
    // tab id (forceNew). For terminals we spawn a fresh shell that
    // inherits the same shellOverride.
    let newTabId: string;
    if (source.kind === 'editor' && source.filePath) {
      newTabId = `edit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const newTab: Tab = {
        id: newTabId,
        title: source.title,
        workspaceId: source.workspaceId,
        kind: 'editor',
        filePath: source.filePath,
      };
      set((s) => ({ tabs: [...s.tabs, newTab] }));
    } else if (source.kind === 'preview') {
      newTabId = `preview-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const newTab: Tab = {
        id: newTabId,
        title: source.title,
        workspaceId: source.workspaceId,
        kind: 'preview',
        previewUrl: source.previewUrl,
      };
      set((s) => ({ tabs: [...s.tabs, newTab] }));
    } else if (source.kind === 'apiclient') {
      // Duplicating an API Client tab opens a fresh workbench — copying
      // the live drafts/responses across would be surprising. The user
      // can re-open saved requests inside the new tab manually.
      newTabId = `apiclient-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const newTab: Tab = {
        id: newTabId,
        title: source.title,
        workspaceId: source.workspaceId,
        kind: 'apiclient',
      };
      set((s) => ({ tabs: [...s.tabs, newTab] }));
    } else if (source.kind === 'claude') {
      // Same folder and settings, fresh conversation — two windows on one
      // conversation could only take turns.
      newTabId = `claude-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      let blob: Record<string, unknown> = {};
      try {
        blob = JSON.parse(source.apiClientState ?? '{}') as Record<string, unknown>;
      } catch {
        /* a corrupt blob just means a default window */
      }
      const newTab: Tab = {
        id: newTabId,
        title: source.title,
        workspaceId: source.workspaceId,
        kind: 'claude',
        apiClientState: JSON.stringify({ ...blob, sessionId: null }),
      };
      set((s) => ({ tabs: [...s.tabs, newTab] }));
    } else {
      newTabId = `term-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const newTab: Tab = {
        id: newTabId,
        title: source.title,
        workspaceId: source.workspaceId,
        kind: 'terminal',
        shellOverride: source.shellOverride,
      };
      set((s) => ({ tabs: [...s.tabs, newTab] }));
    }
    // Now split the leaf around the new tab. `right` for horizontal puts
    // the new leaf on the right; `bottom` for vertical puts it underneath.
    const side: 'right' | 'bottom' = direction === 'horizontal' ? 'right' : 'bottom';
    set((s) => {
      const newLayout = splitLeafForTab(s.layout, sourceLeaf.id, side, newTabId);
      const newLeaf = findLeafContaining(newLayout, newTabId);
      return {
        layout: newLayout,
        focusedPaneId: newLeaf?.id ?? s.focusedPaneId,
        activeTabId: newTabId,
      };
    });
    return newTabId;
  },
  moveTabToPane: (tabId, targetPaneId, beforeTabId) =>
    set((s) => {
      const target = findLeaf(s.layout, targetPaneId);
      if (!target) return s;
      const sourceLeaf = findLeafContaining(s.layout, tabId);
      if (!sourceLeaf) return s;
      // Same leaf, no reposition requested → no-op.
      if (sourceLeaf.id === target.id && !beforeTabId) return s;
      // A tab dragged into a *different* leaf leaves its group behind — a
      // group never spans leaves. Within the same leaf, membership is kept
      // (and re-normalized below so the group stays contiguous).
      const crossLeaf = sourceLeaf.id !== target.id;
      const movedTab = s.tabs.find((t) => t.id === tabId);
      const tabs =
        crossLeaf && movedTab?.groupId
          ? s.tabs.map((t) => (t.id === tabId ? { ...t, groupId: undefined } : t))
          : s.tabs;
      const moved = insertTabIntoLeaf(s.layout, target.id, tabId, beforeTabId ?? null);
      // Prune empties (the source leaf may be empty now). pruneLayout
      // collapses single-child splits as a side effect, which is exactly
      // what we want when a leaf becomes empty.
      let cleaned = pruneLayout(moved, new Set()) ?? moved;
      // Re-normalize the destination leaf so any group there stays a single
      // contiguous run after the insert.
      const destLeaf = findLeafContaining(cleaned, tabId);
      if (destLeaf) {
        cleaned = reorderLeafTabs(
          cleaned,
          destLeaf.id,
          normalizeLeafOrder(destLeaf.tabIds, groupOfMap(tabs)),
        );
      }
      const focusedLeaf = findLeafContaining(cleaned, tabId);
      return {
        tabs,
        layout: cleaned,
        focusedPaneId: focusedLeaf?.id ?? s.focusedPaneId,
        activeTabId: tabId,
        tabGroups: pruneEmptyGroups(s.tabGroups, tabs),
      };
    }),
  splitPaneWithTab: (targetPaneId, side, tabId) =>
    set((s) => {
      if (layoutModeOf(s.workspaces, s.activeWorkspaceId) === 'floating') return s;
      const target = findLeaf(s.layout, targetPaneId);
      if (!target) return s;
      // Splitting a tab into its own new leaf pulls it out of any group.
      const movedTab = s.tabs.find((t) => t.id === tabId);
      const tabs = movedTab?.groupId
        ? s.tabs.map((t) => (t.id === tabId ? { ...t, groupId: undefined } : t))
        : s.tabs;
      const newLayout = splitLeafForTab(s.layout, targetPaneId, side, tabId);
      const cleaned = pruneLayout(newLayout, new Set()) ?? newLayout;
      const focusedLeaf = findLeafContaining(cleaned, tabId);
      return {
        tabs,
        layout: cleaned,
        focusedPaneId: focusedLeaf?.id ?? s.focusedPaneId,
        activeTabId: tabId,
        tabGroups: pruneEmptyGroups(s.tabGroups, tabs),
      };
    }),
  setSplitSizes: (splitId, sizes) =>
    set((s) => ({
      layout: updateSplitSizes(s.layout, splitId, sizes),
    })),
  toggleMaximizePane: (paneId) =>
    set((s) => ({ maximizedPaneId: s.maximizedPaneId === paneId ? null : paneId })),
  hydrate: async () => {
    if (get().hydrated) return;

    // Browser fallback (pnpm dev, no Tauri): seed a default tab so the UI
    // doesn't render empty, but skip SQLite entirely.
    if (!isTauri) {
      const legacy = readLegacyLocalStorage();
      // Stamp the default workspace on every tab so the grid's workspace
      // filter shows them (legacy/browser tabs carry no workspaceId).
      const tabs = (legacy?.tabs ?? [DEFAULT_TAB]).map((t) => ({
        ...t,
        workspaceId: t.workspaceId ?? DEFAULT_WORKSPACE_ID,
      }));
      const activeTabId = legacy?.activeTabId ?? tabs[0]?.id ?? null;
      const leaf = singleLeafLayout(
        tabs.map((t) => t.id),
        activeTabId,
      );
      set({
        tabs,
        activeTabId,
        layout: leaf,
        focusedPaneId: leaf.id,
        workspaces: [DEFAULT_WORKSPACE],
        activeWorkspaceId: DEFAULT_WORKSPACE_ID,
        sessionId: null,
        hydrated: true,
      });
      return;
    }

    try {
      const loaded = await sessionLoad();
      const legacy = readLegacyLocalStorage();

      // Three states to handle:
      //   1. SQLite has tabs → use them (regular reopen).
      //   2. SQLite is empty + legacy LS exists → migrate, persist, use.
      //   3. SQLite is empty + nothing legacy → seed a default tab and persist.
      let tabs: Tab[];
      let activeTabId: string | null;

      if (loaded.tabs.length > 0) {
        tabs = loaded.tabs.map((t) => {
          // The opaque per-tab JSON blob is reused for SSH tabs to hold
          // `sshHostId` — keeps schema migrations untouched and the API
          // client's state survives unchanged for its own tabs.
          let sshHostId: string | undefined;
          if (t.kind === 'ssh' && t.apiclient_state_json) {
            try {
              const parsed = JSON.parse(t.apiclient_state_json) as { sshHostId?: string };
              sshHostId = parsed.sshHostId;
            } catch {
              /* corrupt blob — treat as no host (user can edit) */
            }
          }
          // Diff tabs reuse the same opaque blob to carry the diff root +
          // scope so they restore against the right worktree on reopen.
          let diffRoot: string | undefined;
          let diffScope: 'worktree' | 'staged' | 'head' | undefined;
          if (t.kind === 'diff' && t.apiclient_state_json) {
            try {
              const parsed = JSON.parse(t.apiclient_state_json) as {
                diffRoot?: string;
                diffScope?: 'worktree' | 'staged' | 'head';
              };
              diffRoot = parsed.diffRoot;
              diffScope = parsed.diffScope;
            } catch {
              /* corrupt blob — diff tab will be inert until reopened */
            }
          }
          // Merge and DB tabs each stash their one extra field in the same
          // blob — the conflicted file's repo root, and which saved
          // connection the tab was pointed at.
          let mergeRoot: string | undefined;
          let dbConnectionId: string | undefined;
          if ((t.kind === 'merge' || t.kind === 'db') && t.apiclient_state_json) {
            try {
              const parsed = JSON.parse(t.apiclient_state_json) as {
                mergeRoot?: string;
                dbConnectionId?: string;
              };
              mergeRoot = parsed.mergeRoot;
              dbConnectionId = parsed.dbConnectionId;
            } catch {
              /* corrupt blob — the tab opens in its empty state */
            }
          }
          // Terminal tabs use the same blob to remember which profile they
          // were opened with, where their shell was, and which agent they ran.
          const terminal =
            t.kind === 'terminal' ? decodeTerminalBlob(t.apiclient_state_json) : {};
          return {
            id: t.id,
            title: t.title,
            kind: t.kind,
            filePath: t.file_path ?? undefined,
            previewUrl: t.preview_url ?? undefined,
            apiClientState:
              t.kind === 'apiclient' || t.kind === 'claude'
                ? t.apiclient_state_json ?? undefined
                : undefined,
            sshHostId,
            diffRoot,
            diffScope,
            mergeRoot,
            dbConnectionId,
            ...terminal,
          };
        });
        activeTabId =
          loaded.session.active_tab_id && tabs.some((t) => t.id === loaded.session.active_tab_id)
            ? loaded.session.active_tab_id
            : (tabs[0]?.id ?? null);
      } else if (legacy && legacy.tabs.length > 0) {
        tabs = legacy.tabs;
        activeTabId =
          legacy.activeTabId && tabs.some((t) => t.id === legacy.activeTabId)
            ? legacy.activeTabId
            : (tabs[0]?.id ?? null);
      } else {
        tabs = [DEFAULT_TAB];
        activeTabId = DEFAULT_TAB.id;
      }

      const parsed = parsePersistedLayout(loaded.session.pane_layout);

      // Re-attach group membership: only honour assignments that point at a
      // group we actually loaded and a tab that still exists, then drop any
      // group left with no members. Independent of layout validity.
      let tabGroups: TabGroup[] = [];
      if (parsed) {
        const groupIds = new Set(parsed.groups.map((g) => g.id));
        tabs = tabs.map((t) => {
          const gid = parsed.assignments[t.id];
          return gid && groupIds.has(gid) ? { ...t, groupId: gid } : t;
        });
        tabGroups = pruneEmptyGroups(parsed.groups, tabs);
      }

      // Workspaces: restore the persisted set (or seed a default), then pin
      // every tab to a valid workspace.
      const workspaces =
        parsed && parsed.workspaces.length > 0 ? parsed.workspaces : [DEFAULT_WORKSPACE];
      const workspaceIds = new Set(workspaces.map((w) => w.id));
      let activeWorkspaceId =
        parsed?.activeWorkspaceId && workspaceIds.has(parsed.activeWorkspaceId)
          ? parsed.activeWorkspaceId
          : workspaces[0]!.id;
      const tabWorkspaces = parsed?.tabWorkspaces ?? {};
      tabs = tabs.map((t) => {
        const wid = tabWorkspaces[t.id];
        return { ...t, workspaceId: wid && workspaceIds.has(wid) ? wid : activeWorkspaceId };
      });
      // A restored active workspace with no tabs would show empty on launch —
      // fall back to whichever workspace actually has tabs.
      if (!tabs.some((t) => t.workspaceId === activeWorkspaceId)) {
        const populated = workspaces.find((w) => tabs.some((t) => t.workspaceId === w.id));
        if (populated) activeWorkspaceId = populated.id;
      }
      // Keep activeTabId inside the active workspace.
      if (!tabs.some((t) => t.id === activeTabId && t.workspaceId === activeWorkspaceId)) {
        activeTabId = tabs.find((t) => t.workspaceId === activeWorkspaceId)?.id ?? activeTabId;
      }

      // Layout for the ACTIVE workspace only. Reuse the persisted tree when it
      // covers exactly the active workspace's tabs (the common single-workspace
      // case); otherwise seed a single-leaf layout. Non-active workspaces reseed
      // lazily on first switch — their layouts aren't persisted.
      const activeTabs = tabs.filter((t) => t.workspaceId === activeWorkspaceId);
      let layout: PaneNode;
      let focusedPaneId: string;
      if (
        parsed &&
        layoutCoversTabs(parsed.root, activeTabs) &&
        countLayoutTabs(parsed.root) === activeTabs.length
      ) {
        layout = parsed.root;
        focusedPaneId = findLeaf(layout, parsed.focusedPaneId)
          ? parsed.focusedPaneId
          : allLeaves(layout)[0]!.id;
      } else {
        // Same rule as `restoreWorkspaceLayout`: a tiling workspace has to come
        // back tiled, or every tab but the active one is unreachable. Seeded
        // here rather than via that helper so the restored `activeTabId` wins.
        const ids = activeTabs.map((t) => t.id);
        layout =
          layoutModeOf(workspaces, activeWorkspaceId) === 'tiling'
            ? tileAll(ids, activeTabId)
            : singleLeafLayout(ids, activeTabId);
        focusedPaneId =
          ((activeTabId ? findLeafContaining(layout, activeTabId) : null) ?? allLeaves(layout)[0]!).id;
      }

      // Migration's done — never read the LS key again.
      if (legacy) localStorage.removeItem(LEGACY_LS_KEY);

      const needsWriteBack =
        loaded.tabs.length === 0 ||
        (legacy && legacy.tabs.length > 0 && loaded.tabs.length === 0) ||
        loaded.session.pane_layout == null;
      if (needsWriteBack) {
        await persistTabs(
          loaded.session.id,
          tabs,
          activeTabId,
          serializeLayout(layout, focusedPaneId, tabGroups, tabs, workspaces, activeWorkspaceId),
        );
      }

      set({
        tabs,
        activeTabId,
        layout,
        focusedPaneId,
        tabGroups,
        workspaces,
        activeWorkspaceId,
        sessionId: loaded.session.id,
        hydrated: true,
      });
    } catch (err) {
      // Don't block the UI on a DB failure — fall back to in-memory state.
      console.error('[workspace] hydrate failed; running in-memory only:', err);
      const fresh = singleLeafLayout([DEFAULT_TAB.id], DEFAULT_TAB.id);
      set({
        tabs: [DEFAULT_TAB],
        activeTabId: DEFAULT_TAB.id,
        layout: fresh,
        focusedPaneId: fresh.id,
        sessionId: null,
        hydrated: true,
      });
    }
  },
}));

// ---- Auto-save: debounce writes whenever the persisted slice changes -----

let saveTimer: ReturnType<typeof setTimeout> | null = null;
useWorkspace.subscribe((state, prev) => {
  if (!state.hydrated || !state.sessionId || !isTauri) return;
  // Only fire if the persisted slice actually changed. Dirty flags and
  // transient ptyIds shouldn't trigger writes.
  if (tabSliceEqual(state, prev)) return;

  if (saveTimer) clearTimeout(saveTimer);
  const sessionId = state.sessionId;
  const tabs = state.tabs;
  const activeTabId = state.activeTabId;
  const layoutJson = serializeLayout(
    state.layout,
    state.focusedPaneId,
    state.tabGroups,
    tabs,
    state.workspaces,
    state.activeWorkspaceId,
  );
  saveTimer = setTimeout(() => {
    void persistTabs(sessionId, tabs, activeTabId, layoutJson).catch((err) =>
      console.error('[workspace] persist failed:', err),
    );
  }, DEBOUNCE_MS);
});

/** Kinds the Rust `TabKind` enum and the `tabs.kind` CHECK constraint accept.
 *  Anything else is dropped by `toTabInputs` rather than sent: serde rejects
 *  an unknown variant at the IPC boundary, which fails the *whole* batch —
 *  so one Wingman tab used to silently stop the entire session from saving. */
const PERSISTED_KINDS = new Set<TabInput['kind']>([
  'terminal',
  'editor',
  'preview',
  'apiclient',
  'ssh',
  'diff',
  'db',
  'github',
  'merge',
  'claude',
]);

function toTabInputs(tabs: Tab[]): TabInput[] {
  return tabs
    .filter((t): t is Tab & { kind: TabInput['kind'] } =>
      PERSISTED_KINDS.has(t.kind as TabInput['kind']),
    )
    .map((t) => ({
      id: t.id,
      title: t.title,
      kind: t.kind,
      file_path: t.filePath ?? null,
      preview_url: t.previewUrl ?? null,
      // The opaque JSON column is shared between API Client, SSH, and diff
      // tabs; each kind stores its own shape. PTY/editor/preview tabs leave
      // it null.
      apiclient_state_json:
        t.kind === 'apiclient' || t.kind === 'claude'
          ? t.apiClientState ?? null
          : t.kind === 'ssh' && t.sshHostId
            ? JSON.stringify({ sshHostId: t.sshHostId })
            : t.kind === 'diff' && t.diffRoot
              ? JSON.stringify({ diffRoot: t.diffRoot, diffScope: t.diffScope ?? 'worktree' })
              : t.kind === 'merge' && t.mergeRoot
                ? JSON.stringify({ mergeRoot: t.mergeRoot })
                : t.kind === 'db' && t.dbConnectionId
                  ? JSON.stringify({ dbConnectionId: t.dbConnectionId })
                  : t.kind === 'terminal'
                    ? encodeTerminalBlob(t)
                    : null,
    }));
}

/** A terminal tab's slice of the per-kind JSON blob. Absent fields are left
 *  out so a plain shell tab still stores `null`, exactly as before. */
export function encodeTerminalBlob(
  t: Pick<Tab, 'profileId' | 'cwd' | 'restoreCwd' | 'agentCliId'>,
): string | null {
  const blob: { profileId?: string; cwd?: string; agentCliId?: string } = {};
  if (t.profileId) blob.profileId = t.profileId;
  // A tab restored but never shown hasn't spawned, so it has no live cwd yet —
  // keep the one it was restored with rather than forgetting it.
  const cwd = t.cwd ?? t.restoreCwd;
  if (cwd && !isRemotePathLike(cwd)) blob.cwd = cwd;
  if (t.agentCliId) blob.agentCliId = t.agentCliId;
  return Object.keys(blob).length > 0 ? JSON.stringify(blob) : null;
}

export function decodeTerminalBlob(
  json: string | null | undefined,
): Pick<Tab, 'profileId' | 'restoreCwd' | 'agentCliId'> {
  if (!json) return {};
  try {
    const parsed = JSON.parse(json) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
    const agent = str(parsed.agentCliId);
    return {
      profileId: str(parsed.profileId),
      restoreCwd: str(parsed.cwd),
      agentCliId: agent && agent in AI_CLI_COMMANDS ? (agent as AiCliId) : undefined,
    };
  } catch {
    return {}; // corrupt blob — a plain default shell
  }
}

/** `ssh://…` and similar: a directory on another machine, which a local PTY
 *  can't start in. */
function isRemotePathLike(path: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(path);
}

async function persistTabs(
  sessionId: string,
  tabs: Tab[],
  activeTabId: string | null,
  paneLayout: string | null,
) {
  await sessionSaveTabs(sessionId, toTabInputs(tabs), activeTabId, paneLayout);
}

function tabSliceEqual(a: WorkspaceState, b: WorkspaceState): boolean {
  if (a.activeTabId !== b.activeTabId) return false;
  if (a.focusedPaneId !== b.focusedPaneId) return false;
  if (a.activeWorkspaceId !== b.activeWorkspaceId) return false;
  if (a.tabs.length !== b.tabs.length) return false;
  for (let i = 0; i < a.tabs.length; i++) {
    const x = a.tabs[i]!;
    const y = b.tabs[i]!;
    if (
      x.id !== y.id ||
      x.title !== y.title ||
      x.kind !== y.kind ||
      x.filePath !== y.filePath ||
      x.previewUrl !== y.previewUrl ||
      x.apiClientState !== y.apiClientState ||
      x.sshHostId !== y.sshHostId ||
      x.mergeRoot !== y.mergeRoot ||
      x.dbConnectionId !== y.dbConnectionId ||
      x.profileId !== y.profileId ||
      x.cwd !== y.cwd ||
      x.agentCliId !== y.agentCliId ||
      x.groupId !== y.groupId ||
      x.workspaceId !== y.workspaceId
    ) {
      return false;
    }
  }
  if (!workspacesEqual(a.workspaces, b.workspaces)) return false;
  if (!tabGroupsEqual(a.tabGroups, b.tabGroups)) return false;
  return layoutEqual(a.layout, b.layout);
}

/** Structural compare of the workspace metadata so create/rename/delete all
 *  trigger a persist. */
function workspacesEqual(a: WorkspaceMeta[], b: WorkspaceMeta[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      a[i]!.id !== b[i]!.id ||
      a[i]!.name !== b[i]!.name ||
      a[i]!.icon !== b[i]!.icon ||
      a[i]!.color !== b[i]!.color ||
      a[i]!.mode !== b[i]!.mode
    ) {
      return false;
    }
  }
  return true;
}

/** Structural compare of the group metadata so collapse/rename/recolour all
 *  trigger a persist. */
function tabGroupsEqual(a: TabGroup[], b: TabGroup[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (x.id !== y.id || x.name !== y.name || x.color !== y.color || x.collapsed !== y.collapsed) {
      return false;
    }
  }
  return true;
}

/** Cheap structural compare so the debounce subscriber only fires the
 *  write when the persisted slice actually changes. */
function layoutEqual(a: PaneNode, b: PaneNode): boolean {
  if (a.kind !== b.kind) return false;
  if (a.id !== b.id) return false;
  if (a.kind === 'leaf' && b.kind === 'leaf') {
    if (a.activeTabId !== b.activeTabId) return false;
    if (a.tabIds.length !== b.tabIds.length) return false;
    for (let i = 0; i < a.tabIds.length; i++) {
      if (a.tabIds[i] !== b.tabIds[i]) return false;
    }
    return true;
  }
  if (a.kind === 'split' && b.kind === 'split') {
    if (a.direction !== b.direction) return false;
    if (a.children.length !== b.children.length) return false;
    for (let i = 0; i < a.children.length; i++) {
      if (Math.abs((a.sizes[i] ?? 0) - (b.sizes[i] ?? 0)) > 0.01) return false;
      if (!layoutEqual(a.children[i]!, b.children[i]!)) return false;
    }
    return true;
  }
  return false;
}

function serializeLayout(
  layout: PaneNode,
  focusedPaneId: string,
  groups: TabGroup[],
  tabs: Tab[],
  workspaces: WorkspaceMeta[],
  activeWorkspaceId: string,
): string {
  // Build the membership map from the live tabs so it can never drift from
  // `tab.groupId`. Only emit assignments for groups we're actually persisting.
  const groupIds = new Set(groups.map((g) => g.id));
  const groupAssignments: Record<string, string> = {};
  const tabWorkspaces: Record<string, string> = {};
  for (const t of tabs) {
    if (t.groupId && groupIds.has(t.groupId)) groupAssignments[t.id] = t.groupId;
    if (t.workspaceId) tabWorkspaces[t.id] = t.workspaceId;
  }
  const env: SerializedLayout = {
    v: 1,
    root: layout,
    focusedPaneId,
    groups,
    groupAssignments,
    workspaces,
    activeWorkspaceId,
    tabWorkspaces,
  };
  return JSON.stringify(env);
}

/** Parse a persisted JSON blob, validate the version, and coerce the shape
 *  into in-memory types. Returns null on any structural failure — the caller
 *  falls back to a synthesized single-leaf layout. */
function parsePersistedLayout(
  raw: string | null,
): {
  root: PaneNode;
  focusedPaneId: string;
  groups: TabGroup[];
  assignments: Record<string, string>;
  workspaces: WorkspaceMeta[];
  activeWorkspaceId: string | null;
  tabWorkspaces: Record<string, string>;
} | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SerializedLayout> & {
      root?: unknown;
      focusedPaneId?: unknown;
    };
    if (parsed.v !== 1 || !parsed.root || typeof parsed.focusedPaneId !== 'string') return null;
    const root = coercePaneNode(parsed.root);
    if (!root) return null;
    return {
      root,
      focusedPaneId: parsed.focusedPaneId,
      groups: coerceGroups(parsed.groups),
      assignments: coerceAssignments(parsed.groupAssignments),
      workspaces: coerceWorkspaces(parsed.workspaces),
      activeWorkspaceId:
        typeof parsed.activeWorkspaceId === 'string' ? parsed.activeWorkspaceId : null,
      tabWorkspaces: coerceAssignments(parsed.tabWorkspaces),
    };
  } catch {
    return null;
  }
}

/** Coerce persisted workspace metadata into the in-memory shape, dropping any
 *  malformed entries. */
function coerceWorkspaces(raw: unknown): WorkspaceMeta[] {
  if (!Array.isArray(raw)) return [];
  const out: WorkspaceMeta[] = [];
  const seen = new Set<string>();
  for (const w of raw) {
    if (!w || typeof w !== 'object') continue;
    const { id, name, icon, color, mode } = w as {
      id?: unknown;
      name?: unknown;
      icon?: unknown;
      color?: unknown;
      mode?: unknown;
    };
    if (typeof id !== 'string' || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name: typeof name === 'string' && name.trim() ? name : 'Workspace',
      ...(typeof icon === 'string' && icon ? { icon } : {}),
      ...(typeof color === 'string' && VALID_GROUP_COLORS.has(color)
        ? { color: color as TabGroupColorId }
        : {}),
      // Anything unrecognised falls through as undefined, i.e. tiling.
      ...(LAYOUT_MODES.includes(mode as LayoutMode) ? { mode: mode as LayoutMode } : {}),
    });
  }
  return out;
}

const VALID_GROUP_COLORS: ReadonlySet<string> = new Set([
  'slate',
  'blue',
  'cyan',
  'green',
  'amber',
  'orange',
  'rose',
  'violet',
]);

/** Coerce the optional `groups` array, dropping anything malformed. Absent or
 *  corrupt → empty list (the layout just has no groups). */
function coerceGroups(raw: unknown): TabGroup[] {
  if (!Array.isArray(raw)) return [];
  const out: TabGroup[] = [];
  for (const g of raw) {
    if (!g || typeof g !== 'object') continue;
    const r = g as Record<string, unknown>;
    if (typeof r.id !== 'string') continue;
    const color = typeof r.color === 'string' && VALID_GROUP_COLORS.has(r.color)
      ? (r.color as TabGroupColorId)
      : 'blue';
    out.push({
      id: r.id,
      name: typeof r.name === 'string' ? r.name : '',
      color,
      collapsed: r.collapsed === true,
    });
  }
  return out;
}

function coerceAssignments(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string') out[k] = v;
  }
  return out;
}

function coercePaneNode(raw: unknown): PaneNode | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.kind === 'leaf') {
    if (typeof r.id !== 'string') return null;
    if (!Array.isArray(r.tabIds)) return null;
    const tabIds = r.tabIds.filter((s): s is string => typeof s === 'string');
    const activeTabId = typeof r.activeTabId === 'string' ? r.activeTabId : (tabIds[0] ?? null);
    return { kind: 'leaf', id: r.id, tabIds, activeTabId };
  }
  if (r.kind === 'split') {
    if (typeof r.id !== 'string') return null;
    if (r.direction !== 'horizontal' && r.direction !== 'vertical') return null;
    if (!Array.isArray(r.children) || !Array.isArray(r.sizes)) return null;
    const children: PaneNode[] = [];
    for (const c of r.children) {
      const child = coercePaneNode(c);
      if (!child) return null;
      children.push(child);
    }
    if (children.length < 2) return null;
    const sizes = r.sizes
      .map((n) => (typeof n === 'number' ? n : 0))
      .slice(0, children.length);
    while (sizes.length < children.length) sizes.push(100 / children.length);
    return { kind: 'split', id: r.id, direction: r.direction, children, sizes };
  }
  return null;
}

/** Sanity check that a persisted layout still references the tab ids we
 *  actually loaded. Drift here would leave the user staring at empty panes,
 *  so we fall back to a synthesized layout in that case. */
export function layoutCoversTabs(layout: PaneNode, tabs: Tab[]): boolean {
  const have = new Set(tabs.map((t) => t.id));
  const referenced = new Set<string>();
  for (const leaf of allLeaves(layout)) {
    for (const id of leaf.tabIds) referenced.add(id);
  }
  // Every referenced id must exist; missing entries kill the layout. Extra
  // tabs (i.e. tabs[] has ids the layout doesn't reference) are recoverable
  // — we'd just dock them in the focused leaf — but for v1 we play it safe
  // and resynthesize from scratch.
  for (const id of referenced) {
    if (!have.has(id)) return false;
  }
  return referenced.size === have.size;
}

/** Read the pre-SQLite zustand-persist blob, if any. Returns null on
 *  any parse failure — migration shouldn't be the thing that wedges launch. */
function readLegacyLocalStorage(): { tabs: Tab[]; activeTabId: string | null } | null {
  if (typeof localStorage === 'undefined') return null;
  const raw = localStorage.getItem(LEGACY_LS_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { state?: { tabs?: Tab[]; activeTabId?: string | null } };
    const tabs = parsed.state?.tabs ?? [];
    if (!Array.isArray(tabs)) return null;
    const cleaned: Tab[] = tabs
      .filter((t) => t && typeof t.id === 'string' && (t.kind === 'terminal' || t.kind === 'editor'))
      .map((t) => ({
        id: t.id,
        title: typeof t.title === 'string' ? t.title : 'untitled',
        kind: t.kind,
        filePath: typeof t.filePath === 'string' ? t.filePath : undefined,
      }));
    return { tabs: cleaned, activeTabId: parsed.state?.activeTabId ?? null };
  } catch {
    return null;
  }
}

async function resetRootToHome(): Promise<void> {
  if (!isTauri) return;
  try {
    const home = await fsDefaultRoot();
    if (home) useFiles.getState().setRoot(home);
  } catch {
    // Best-effort — fall through and let the terminal spawn with whatever
    // root the tree currently has.
  }
}

function basename(p: string): string {
  const cleaned = p.replace(/[\\/]+$/, '');
  const idx = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'));
  return idx >= 0 ? cleaned.slice(idx + 1) : cleaned;
}
