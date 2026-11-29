import { useEffect, useMemo, useRef, useState } from 'react';
import { WingmanSettings } from './wingman/WingmanSettings';
import { ClaudeSettings } from './claude/ClaudeSettings';
import {
  Cpu,
  Keyboard,
  Terminal as TerminalIcon,
  Palette,
  Eye,
  EyeOff,
  Check,
  Minus,
  Plus,
  X,
  Info,
  Monitor,
  Search,
  RotateCcw,
  AlertTriangle,
  Github,
  ExternalLink,
  Lock,
  FileCode2,
  PanelLeft,
  ArrowUp,
  ArrowDown,
  KeyRound,
  Bot,
  Sparkles,
  ArrowUpCircle,
  Loader2,
  ClipboardCopy,
  Trash2,
  Download,
  Upload,
  FolderOpen,
  Bell,
  ChevronRight,
  Wand2,
} from 'lucide-react';
import {
  DEFAULT_AI_MODEL,
  DEFAULT_SEARCH_IGNORE_DIRS,
  DEFAULT_USAGE_AGENTS,
  exportSettingsJson,
  flushSettingsSave,
  importSettingsJson,
  MAX_TILE_GAP,
  MIN_TILE_GAP,
  useSettings,
  type TerminalProfile,
  type UsageAgent,
} from '../state/settings';
import { checkForUpdate, installUpdate, type UpdateInfo } from '../lib/updater';
import {
  diagnosticsClear,
  diagnosticsCollect,
  diagnosticsSummary,
  fsPickFiles,
  fsPickSaveFile,
  fsReadFile,
  fsReveal,
  fsWriteFile,
  getAppVersion,
  type DiagnosticsSummary,
} from '../lib/tauri';
import { copyText } from '../lib/clipboard';
import { toast, toastError } from '../state/toast';
import { askConfirm } from '../state/confirm';
import { friendlyError } from '../lib/friendlyError';
import { Button, ErrorNote, Input } from './ui';
import { isValidPattern, type HighlightRule } from '../lib/highlightRules';
import { ANTHROPIC_KEY_SECRET } from '../lib/ai';
import { useFiles, type SidebarView } from '../state/files';
import { LAYOUT_MODES, type LayoutMode } from '../state/workspace';
import { LAYOUT_MODE_INFO, LayoutModeGlyph } from './LayoutModeGlyph';
import { useSidebarLayout } from '../state/sidebarLayout';
import { normalizeOrder, PINNED_VIEW, SIDEBAR_VIEW_BY_ID } from '../lib/sidebarViews';
import {
  isTauri,
  ptyHostEndAll,
  ptyHostList,
  ptyListShells,
  secretDelete,
  secretGet,
  secretList,
  secretSet,
  type ShellInfo,
} from '../lib/tauri';
import { cn } from '../lib/cn';
import { MAX_FONT_SIZE, MIN_FONT_SIZE } from '../themes';
import {
  ACTION_META,
  ACTION_ORDER,
  DEFAULT_BINDINGS,
  REFERENCE_CATEGORIES,
  REFERENCE_SHORTCUTS,
  bindingFromEvent,
  findConflict,
  formatBinding,
  getBinding,
  useShortcuts,
  type ActionCategory,
  type ActionId,
  type KeyBinding,
} from '../state/shortcuts';
import { getCurrentWindow } from '@tauri-apps/api/window';

type Pane =
  | 'appearance'
  | 'editor'
  | 'terminal'
  | 'sidebar'
  | 'shortcuts'
  | 'wingman'
  | 'claude'
  | 'ai'
  | 'startup'
  | 'secrets'
  | 'about';

/**
 * The rail, in clusters.
 *
 * Ten flat rows made you read every label to find one setting. Grouped, the
 * eye picks a cluster first and scans three or four rows instead of ten.
 * Appearance sits above the first label, ungrouped — it is where the window
 * opens, so it reads as the home row rather than a member of a set.
 */
const NAV: { label?: string; items: { id: Pane; icon: typeof Cpu; label: string }[] }[] = [
  { items: [{ id: 'appearance', icon: Palette, label: 'Appearance' }] },
  {
    label: 'Workspace',
    items: [
      { id: 'editor', icon: FileCode2, label: 'Editor' },
      { id: 'terminal', icon: TerminalIcon, label: 'Terminal' },
      { id: 'sidebar', icon: PanelLeft, label: 'Sidebar' },
      { id: 'shortcuts', icon: Keyboard, label: 'Shortcuts' },
    ],
  },
  {
    label: 'Tools',
    items: [
      { id: 'wingman', icon: Bot, label: 'Wingman' },
      { id: 'claude', icon: Sparkles, label: 'Claude Code' },
      { id: 'ai', icon: Wand2, label: 'Command bar AI' },
    ],
  },
  {
    label: 'System',
    items: [
      { id: 'startup', icon: Monitor, label: 'Startup' },
      { id: 'secrets', icon: KeyRound, label: 'Secrets' },
      { id: 'about', icon: Info, label: 'About' },
    ],
  },
];

const PANE_LABEL = Object.fromEntries(
  NAV.flatMap((g) => g.items.map((i) => [i.id, i.label])),
) as Record<Pane, string>;

/** Disclosures a search result can open. */
type Reveal = 'terminal-more' | 'claude-usage';

/**
 * Every group and row title, by hand. A static list goes stale when a setting
 * is added, but walking the rendered panes would mean mounting all of them.
 * `group` is the Group title to scroll to.
 */
const SEARCH_INDEX: { pane: Pane; label: string; group?: string; reveal?: Reveal; keywords?: string }[] = [
  { pane: 'appearance', label: 'Font size', group: 'Code text', keywords: 'text zoom bigger smaller' },
  { pane: 'appearance', label: 'Pane spacing', group: 'Pane spacing', keywords: 'gap tiles split' },
  { pane: 'editor', label: 'Vim mode', group: 'Editing', keywords: 'keybindings modal multi-cursor' },
  { pane: 'editor', label: 'Language servers', group: 'Language servers', keywords: 'lsp diagnostics completion hover' },
  { pane: 'editor', label: 'Format on save', group: 'Language servers', keywords: 'formatter prettier' },
  { pane: 'editor', label: 'Code navigation', group: 'Navigation', keywords: 'go to definition references rename' },
  { pane: 'terminal', label: 'Shell', group: 'Shell', keywords: 'default shell bash zsh powershell fish' },
  { pane: 'terminal', label: 'Relaunch agents on startup', group: 'Agent tabs', keywords: 'agent tabs resume' },
  { pane: 'terminal', label: 'Notifications', group: 'Notifications', keywords: 'notify long command sound osc 133' },
  { pane: 'terminal', label: 'Terminal profiles', group: 'Profiles', reveal: 'terminal-more', keywords: 'arguments working directory' },
  { pane: 'terminal', label: 'Highlight rules', group: 'Highlight rules', reveal: 'terminal-more', keywords: 'regex colour color pattern bell' },
  { pane: 'terminal', label: 'Background terminals', group: 'Background terminals', reveal: 'terminal-more', keywords: 'persistent keep running sessions end' },
  { pane: 'sidebar', label: 'Activity rail', group: 'Activity rail', keywords: 'views order hide' },
  { pane: 'sidebar', label: 'Show hidden files', group: 'File tree', keywords: 'dotfiles explorer' },
  { pane: 'sidebar', label: 'File search', group: 'File search', keywords: 'ignore folders node_modules' },
  { pane: 'shortcuts', label: 'Keyboard shortcuts', keywords: 'keybindings keys rebind reset' },
  { pane: 'wingman', label: 'Wingman connection', group: 'Connection', keywords: 'daemon address token' },
  { pane: 'claude', label: 'Permission mode', group: 'Permissions and spending', keywords: 'plan ask auto edits bypass' },
  { pane: 'claude', label: 'Claude model', group: 'Permissions and spending', keywords: 'opus sonnet haiku' },
  { pane: 'claude', label: 'Spend cap per turn', group: 'Permissions and spending', keywords: 'budget cost usd' },
  { pane: 'claude', label: 'Usage commands', group: 'Usage commands', reveal: 'claude-usage', keywords: 'tokens credits cost ccusage status bar' },
  { pane: 'ai', label: 'Anthropic API key', group: 'Command suggestions', keywords: 'ai key ctrl+k' },
  { pane: 'ai', label: 'Command bar model', group: 'Command suggestions', keywords: 'ai model claude' },
  { pane: 'startup', label: 'Open Arc at login', group: 'Launching', keywords: 'launch startup boot' },
  { pane: 'startup', label: 'Restore window position and size', group: 'Launching', keywords: 'window' },
  { pane: 'startup', label: 'Default workspace layout', group: 'Default workspace layout', keywords: 'layout mode tiles tabs' },
  { pane: 'secrets', label: 'Secrets', keywords: 'keychain vault credential token env' },
  { pane: 'about', label: 'Updates', group: 'Updates', keywords: 'version check install' },
  { pane: 'about', label: 'Diagnostics', group: 'Diagnostics', keywords: 'crash log bug report' },
  { pane: 'about', label: 'Settings backup', group: 'Settings backup', keywords: 'export import' },
];

export function searchSettings(query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return SEARCH_INDEX.filter((e) =>
    `${e.label} ${e.group ?? ''} ${PANE_LABEL[e.pane]} ${e.keywords ?? ''}`.toLowerCase().includes(q),
  );
}

export function SettingsPage() {
  const {
    defaultShell,
    fontSize,
    launchAtLogin,
    restoreWindowState,
    editorVimMode,
    editorLsp,
    editorFormatOnSave,
    notifyLongCommands,
    notifyThresholdSecs,
    notifySound,
    setDefaultShell,
    defaultLayoutMode,
    setDefaultLayoutMode,
    tileGap,
    setTileGap,
    setFontSize,
    setLaunchAtLogin,
    setRestoreWindowState,
    setEditorVimMode,
    setEditorFormatOnSave,
    setEditorLsp,
    setNotifyLongCommands,
    setNotifyThresholdSecs,
    setNotifySound,
  } = useSettings();

  const [pane, setPane] = useState<Pane>('appearance');
  const [query, setQuery] = useState('');
  // A search jump remounts the pane (so a disclosure can start open) and
  // scrolls its group into view.
  const [jump, setJump] = useState<{ n: number; group?: string; reveal?: Reveal }>({ n: 0 });
  const results = useMemo(() => searchSettings(query), [query]);
  const openResult = (r: (typeof SEARCH_INDEX)[number]) => {
    setPane(r.pane);
    setJump((j) => ({ n: j.n + 1, group: r.group, reveal: r.reveal }));
  };
  useEffect(() => {
    if (!jump.group) return;
    document
      .querySelector(`[data-group="${CSS.escape(jump.group)}"]`)
      ?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [jump]);
  const [shells, setShells] = useState<ShellInfo[] | null>(null);

  useEffect(() => {
    if (!isTauri || shells !== null) return;
    let cancelled = false;
    void ptyListShells()
      .then((list) => !cancelled && setShells(list))
      .catch(() => !cancelled && setShells([]));
    return () => {
      cancelled = true;
    };
  }, [shells]);

  const close = () => {
    if (!isTauri) return;
    // Persist any pending (debounced) change before the window is destroyed,
    // otherwise a quick toggle-then-close is lost.
    void flushSettingsSave()
      .catch(() => {})
      .finally(
        () =>
          void getCurrentWindow()
            .close()
            .catch(() => {}),
      );
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="flex h-screen w-screen flex-col text-fg-base">
      {/* Title bar — frameless window needs an explicit drag region. */}
      <div
        data-tauri-drag-region
        className="material-toolbar relative flex h-9 items-center justify-center px-3"
      >
        <span className="font-display text-sm font-semibold tracking-tight text-fg-base">
          Settings
        </span>
        <button
          onClick={close}
          className="group absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-fg-subtle transition-all duration-200 ease-out hover:bg-status-err/15 hover:text-status-err active:scale-95"
          aria-label="Close settings"
          title="Close (esc)"
        >
          <X size={13} strokeWidth={2.2} />
        </button>
      </div>

      <div className="flex min-h-0 flex-1">
        <aside className="material-sidebar flex w-[228px] shrink-0 flex-col">
          <div className="px-3 pt-4">
            <div className="flex items-center gap-2 rounded-md bg-bg-base px-2.5 focus-within:ring-1 focus-within:ring-accent/50">
              <Search size={13} strokeWidth={2.1} className="shrink-0 text-fg-subtle" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && query) {
                    // Clear first; only an empty field lets Escape close the window.
                    e.stopPropagation();
                    setQuery('');
                  } else if (e.key === 'Enter' && results[0]) {
                    openResult(results[0]);
                  }
                }}
                placeholder="Search settings"
                aria-label="Search settings"
                spellCheck={false}
                autoComplete="off"
                className="h-8 min-w-0 flex-1 bg-transparent font-display text-sm text-fg-base placeholder:text-fg-subtle focus:outline-none"
              />
            </div>
          </div>
          <nav className="flex flex-1 flex-col gap-5 overflow-y-auto px-3 py-4">
            {query.trim() ? (
              results.length === 0 ? (
                <p className="px-2.5 font-display text-xs text-fg-subtle">No settings match.</p>
              ) : (
                <div className="flex flex-col gap-px">
                  {results.map((r) => (
                    <button
                      key={`${r.pane}:${r.label}`}
                      onClick={() => openResult(r)}
                      className={cn(
                        'flex flex-col rounded-md px-2.5 py-[7px] text-left font-display hover:bg-surface-2',
                        pane === r.pane && 'bg-accent-soft',
                      )}
                    >
                      <span className="text-sm tracking-tight text-fg-base">{r.label}</span>
                      <span className="text-2xs text-fg-subtle">{PANE_LABEL[r.pane]}</span>
                    </button>
                  ))}
                </div>
              )
            ) : NAV.map((group, i) => (
              <div key={group.label ?? i}>
                {group.label && (
                  <div className="mb-1 px-2.5 font-display text-xs font-medium text-fg-subtle">
                    {group.label}
                  </div>
                )}
                <div className="flex flex-col gap-px">
                  {group.items.map((item) => (
                    <SidebarRow
                      key={item.id}
                      icon={item.icon}
                      label={item.label}
                      active={pane === item.id}
                      onClick={() => setPane(item.id)}
                    />
                  ))}
                </div>
              </div>
            ))}
          </nav>

          <div className="px-4 py-3 font-display text-2xs text-fg-subtle">
            Changes save as you make them.
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
          {/* One measure for every pane. At the default window width this
              sits just inside the padding; widen the window and it centres
              rather than stretching the line length past readable. */}
          <div key={jump.n} className="mx-auto w-full max-w-[660px] px-10 py-9">
            {pane === 'appearance' && (
              <AppearancePane
                fontSize={fontSize}
                onFontSizeChange={setFontSize}
                tileGap={tileGap}
                onTileGapChange={setTileGap}
              />
            )}
            {pane === 'shortcuts' && <ShortcutsPane />}
            {pane === 'terminal' && (
              <TerminalPane
                shells={shells}
                defaultShell={defaultShell}
                onPickShell={setDefaultShell}
                notifyLongCommands={notifyLongCommands}
                notifyThresholdSecs={notifyThresholdSecs}
                notifySound={notifySound}
                onNotifyLongCommandsChange={setNotifyLongCommands}
                onNotifyThresholdChange={setNotifyThresholdSecs}
                onNotifySoundChange={setNotifySound}
                showMore={jump.reveal === 'terminal-more'}
              />
            )}
            {pane === 'editor' && (
              <EditorPane
                vimMode={editorVimMode}
                onVimModeChange={setEditorVimMode}
                lsp={editorLsp}
                onLspChange={setEditorLsp}
                formatOnSave={editorFormatOnSave}
                onFormatOnSaveChange={setEditorFormatOnSave}
              />
            )}
            {pane === 'sidebar' && <SidebarSettingsPane />}
            {pane === 'startup' && (
              <StartupPane
                launchAtLogin={launchAtLogin}
                restoreWindowState={restoreWindowState}
                defaultLayoutMode={defaultLayoutMode}
                onDefaultLayoutModeChange={setDefaultLayoutMode}
                onLaunchAtLoginChange={setLaunchAtLogin}
                onRestoreWindowStateChange={setRestoreWindowState}
              />
            )}
            {pane === 'secrets' && <SecretsPane />}
            {pane === 'wingman' && <WingmanPane />}
            {pane === 'claude' && <ClaudePane showUsage={jump.reveal === 'claude-usage'} />}
            {pane === 'ai' && <AiPane />}
            {pane === 'about' && <AboutPane />}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Appearance ────────────────────────────────────────────

/** Arc has one look; the only visual setting left is how big code reads. */
function AppearancePane({
  fontSize,
  onFontSizeChange,
  tileGap,
  onTileGapChange,
}: {
  fontSize: number;
  onFontSizeChange: (size: number) => void;
  tileGap: number;
  onTileGapChange: (px: number) => void;
}) {
  return (
    <>
      <PaneHeader
        title="Appearance"
        blurb="Text size for the terminal and editors. Changes apply to every Arc window as you make them."
      />
      <Group title="Code text">
        <Rows>
          <Row
            label="Font size"
            control={
              <div className="inline-flex items-stretch overflow-hidden rounded-md border border-edge-2">
                <button
                  onClick={() => onFontSizeChange(fontSize - 1)}
                  disabled={fontSize <= MIN_FONT_SIZE}
                  className="flex h-8 w-8 items-center justify-center text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg-base disabled:opacity-30 disabled:hover:bg-transparent"
                  aria-label="Decrease font size"
                >
                  <Minus size={12} />
                </button>
                <div className="flex h-8 w-14 items-center justify-center border-x border-edge-2 text-sm tabular-nums text-fg-base">
                  {fontSize}px
                </div>
                <button
                  onClick={() => onFontSizeChange(fontSize + 1)}
                  disabled={fontSize >= MAX_FONT_SIZE}
                  className="flex h-8 w-8 items-center justify-center text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg-base disabled:opacity-30 disabled:hover:bg-transparent"
                  aria-label="Increase font size"
                >
                  <Plus size={12} />
                </button>
              </div>
            }
          />
        </Rows>
      </Group>

      <Group title="Pane spacing" hint="Space between split panes.">
        <Rows>
          <Row
            label="Gap between tiles"
            control={<TileGapControl value={tileGap} onChange={onTileGapChange} />}
          />
        </Rows>
      </Group>
    </>
  );
}

// ─── Startup ────────────────────────────────────────────

/** What Arc does when it opens: whether it opens at all, where the window
 *  lands, and how new workspaces are arranged. */
function StartupPane({
  launchAtLogin,
  restoreWindowState,
  defaultLayoutMode,
  onDefaultLayoutModeChange,
  onLaunchAtLoginChange,
  onRestoreWindowStateChange,
}: {
  launchAtLogin: boolean;
  restoreWindowState: boolean;
  defaultLayoutMode: LayoutMode;
  onDefaultLayoutModeChange: (m: LayoutMode) => void;
  onLaunchAtLoginChange: (on: boolean) => void;
  onRestoreWindowStateChange: (on: boolean) => void;
}) {
  return (
    <>
      <PaneHeader
        title="Startup"
        blurb="How Arc opens, and how new workspaces are laid out. Window changes take effect next launch."
      />

      <Group title="Launching">
        <Rows>
          <ToggleRow
            label="Open Arc at login"
            hint="Starts Arc when you sign in to your computer."
            checked={launchAtLogin}
            onChange={() => onLaunchAtLoginChange(!launchAtLogin)}
          />
          <ToggleRow
            label="Restore window position and size"
            hint="Re-opens where and how big it was when you last closed it."
            checked={restoreWindowState}
            onChange={() => onRestoreWindowStateChange(!restoreWindowState)}
          />
        </Rows>
      </Group>

      <Group
        title="Default workspace layout"
        hint="How panes are arranged in workspaces you create from now on. Switch an open workspace from the command palette."
      >
        <div className="grid grid-cols-3 gap-3">
          {LAYOUT_MODES.map((m) => (
            <LayoutModeCard
              key={m}
              mode={m}
              active={defaultLayoutMode === m}
              onPick={() => onDefaultLayoutModeChange(m)}
            />
          ))}
        </div>
      </Group>
    </>
  );
}

/** Slider + number input, kept in lockstep. The slider commits on every
 *  drag tick (it can't hold an invalid intermediate value); the number
 *  input gets its own draft so a mid-edit state like an empty box or a
 *  leading "-" doesn't get clamped back out from under the caret on every
 *  keystroke — it only commits on blur/Enter, same as the other free-text
 *  numeric settings in this file. */
function TileGapControl({
  value,
  onChange,
}: {
  value: number;
  onChange: (px: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);

  const commit = () => {
    const n = Number.parseInt(draft, 10);
    if (Number.isFinite(n)) onChange(n);
    else setDraft(String(value));
  };

  return (
    <div className="flex items-center gap-3">
      <input
        type="range"
        min={MIN_TILE_GAP}
        max={MAX_TILE_GAP}
        step={1}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1.5 w-36 cursor-pointer appearance-none rounded-full bg-surface-2 accent-accent"
        aria-label="Gap between tiles"
      />
      <input
        type="number"
        min={MIN_TILE_GAP}
        max={MAX_TILE_GAP}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
        className="w-14 rounded-md border border-edge-2 bg-bg-base px-2 py-1 text-right font-mono text-sm text-fg-base outline-none focus:border-accent/45"
        aria-label="Gap between tiles in pixels"
      />
      <span className="font-display text-xs text-fg-subtle">px</span>
    </div>
  );
}

/** A boolean setting. Lives inside a `Rows` container, which supplies the
 *  border and the hairline above it. */
function ToggleRow({
  label,
  hint,
  checked,
  onChange,
  disabled = false,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: () => void;
  /** Dims the row and blocks the switch - for a setting that only means
   *  something while another one is on. */
  disabled?: boolean;
}) {
  return (
    <Row
      label={label}
      hint={hint}
      disabled={disabled}
      control={
        <Switch checked={checked} onChange={onChange} ariaLabel={label} disabled={disabled} />
      }
    />
  );
}

/** A read-only keys -> action row. Used where the feature has no toggle of its
 *  own and the useful thing to show is how to invoke it. */
/** A fixed (not rebindable) combo, written the platform's way. */
const combo = (code: string, mods: Partial<KeyBinding> = {}) =>
  formatBinding({ code, ctrl: false, shift: false, alt: false, meta: false, ...mods });
/** "⌘" on a Mac, "Ctrl+" elsewhere, for modifier-click hints. */
const MOD_PREFIX = combo('KeyX', { ctrl: true }).slice(0, -1);

function ShortcutHint({ keys, label }: { keys: string; label: string }) {
  return (
    <Row
      label={label}
      control={
        <kbd className="rounded-md border border-edge-2 bg-bg-base px-2 py-1 font-mono text-xs text-fg-muted">
          {keys}
        </kbd>
      }
    />
  );
}

function Switch({
  checked,
  onChange,
  ariaLabel,
  disabled = false,
}: {
  checked: boolean;
  onChange: () => void;
  ariaLabel: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onChange}
      className={cn(
        'relative inline-flex h-[20px] w-[34px] shrink-0 items-center rounded-full border transition-colors duration-150 ease-apple',
        disabled ? 'cursor-not-allowed' : 'cursor-pointer',
        // Off is a visible track with a muted knob, not a lone dot.
        checked ? 'border-transparent bg-accent' : 'border-transparent bg-bg-hover',
      )}
    >
      <span
        className={cn(
          'pointer-events-none inline-block h-[14px] w-[14px] transform rounded-full transition-transform duration-150 ease-apple',
          checked ? 'translate-x-[17px] bg-bg-base' : 'translate-x-[3px] bg-fg-muted',
        )}
      />
    </button>
  );
}

/** Picker card for the default workspace layout. The preview draws the same
 *  arrangement each mode actually produces, so the choice is legible without
 *  reading the label. */
function LayoutModeCard({
  mode,
  active,
  onPick,
}: {
  mode: LayoutMode;
  active: boolean;
  onPick: () => void;
}) {
  const { label, hint } = LAYOUT_MODE_INFO[mode];
  return (
    <button
      onClick={onPick}
      aria-pressed={active}
      className={cn(
        'group flex flex-col items-stretch overflow-hidden rounded-lg border text-left transition-all duration-150 ease-apple',
        active
          ? 'border-accent/60 ring-1 ring-accent/40'
          : 'border-border-subtle hover:border-border-strong',
      )}
    >
      <div className="flex h-20 items-center justify-center bg-bg-base">
        <LayoutModeGlyph mode={mode} className="h-[46px] w-[74px]" />
      </div>
      <div className="flex items-center justify-between bg-bg-panel px-3 py-2">
        <div className="min-w-0">
          <div className="font-display text-sm font-medium tracking-tight text-fg-base">
            {label}
          </div>
          <div className="truncate font-display text-2xs text-fg-subtle">{hint}</div>
        </div>
        {active && <Check size={11} className="shrink-0 text-accent" />}
      </div>
    </button>
  );
}

// ─── Shortcuts ─────────────────────────────────────────────────────────────

const SHORTCUT_CATEGORIES: ActionCategory[] = ['Workspace', 'Terminal', 'Editor', 'Debug', 'SSH', 'AI CLIs', 'Help'];

function ShortcutsPane() {
  const overrides = useShortcuts((s) => s.overrides);
  const setBinding = useShortcuts((s) => s.setBinding);
  const resetBinding = useShortcuts((s) => s.resetBinding);
  const resetAll = useShortcuts((s) => s.resetAll);
  const clearBinding = useShortcuts((s) => s.clearBinding);

  const [query, setQuery] = useState('');
  const [capturing, setCapturing] = useState<ActionId | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ACTION_ORDER.filter((id) => {
      if (!q) return true;
      const m = ACTION_META[id];
      return (
        m.label.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q) ||
        formatBinding(currentBinding(id, overrides)).toLowerCase().includes(q)
      );
    });
  }, [query, overrides]);

  const filteredRef = useMemo(() => {
    const q = query.trim().toLowerCase();
    return REFERENCE_SHORTCUTS.filter((s) => {
      if (!q) return true;
      return (
        s.label.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        s.keys.toLowerCase().includes(q)
      );
    });
  }, [query]);

  const noMatches = filtered.length === 0 && filteredRef.length === 0;

  return (
    <>
      <PaneHeader
        title="Shortcuts"
        blurb="Click any binding to change it. Built-in shortcuts are listed for reference and cannot be rebound."
      />

      <div className="mb-6 flex items-center gap-3">
        <div className="flex flex-1 items-center gap-2.5 rounded-md border border-edge-2 bg-surface-1 px-3 py-2 focus-within:border-accent/45 focus-within:shadow-focus">
          <Search size={13} strokeWidth={2.1} className="shrink-0 text-fg-subtle" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by action or key"
            aria-label="Filter shortcuts"
            className="min-w-0 flex-1 bg-transparent font-display text-sm text-fg-base placeholder:text-fg-subtle focus:outline-none"
            autoComplete="off"
            spellCheck={false}
          />
          {query && (
            <button
              onClick={() => setQuery('')}
              className="shrink-0 rounded p-0.5 text-fg-subtle hover:bg-surface-2 hover:text-fg-base"
              aria-label="Clear filter"
            >
              <X size={11} strokeWidth={2.2} />
            </button>
          )}
        </div>
        <button
          onClick={() =>
            void askConfirm({
              title: 'Reset all shortcuts to their defaults?',
              confirmLabel: 'Reset all',
            }).then((ok) => ok && resetAll())
          }
          className="flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-2 font-display text-xs text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg-base"
          title="Restore every shortcut to its default"
        >
          <RotateCcw size={11} strokeWidth={2.1} />
          Reset all
        </button>
      </div>

      {SHORTCUT_CATEGORIES.map((cat) => {
        const rows = filtered.filter((id) => ACTION_META[id].category === cat);
        if (rows.length === 0) return null;
        return (
          <Group key={cat} title={cat}>
            <Rows>
              {rows.map((id) => (
                <ShortcutRow
                  key={id}
                  id={id}
                  capturing={capturing === id}
                  onStartCapture={() => setCapturing(id)}
                  onCapture={(binding) => {
                    setBinding(id, binding);
                    setCapturing(null);
                  }}
                  onClearBinding={() => {
                    clearBinding(id);
                    setCapturing(null);
                  }}
                  onCancel={() => setCapturing(null)}
                  onReset={() => resetBinding(id)}
                  overrides={overrides}
                />
              ))}
            </Rows>
          </Group>
        );
      })}

      {filteredRef.length > 0 && (
        <>
          <h3 className="mb-4 mt-12 font-display text-sm font-semibold tracking-tight text-fg-base">
            Built in
            <span className="ml-2 font-normal text-fg-subtle">not rebindable</span>
          </h3>
          {REFERENCE_CATEGORIES.map((cat) => {
            const rows = filteredRef.filter((s) => s.category === cat);
            if (rows.length === 0) return null;
            return (
              <Group key={cat} title={cat}>
                <Rows>
                  {rows.map((s) => (
                    <Row
                      key={`${cat}:${s.label}`}
                      label={s.label}
                      hint={s.description}
                      control={
                        <span className="rounded-md border border-edge-2 bg-bg-base px-2.5 py-1 font-mono text-xs text-fg-muted">
                          {s.keys}
                        </span>
                      }
                    />
                  ))}
                </Rows>
              </Group>
            );
          })}
        </>
      )}

      {noMatches && (
        <div className="rounded-squircle border border-edge-1 bg-surface-1 px-6 py-14 text-center">
          <p className="font-display text-sm text-fg-muted">Nothing matches “{query}”.</p>
          <button
            onClick={() => setQuery('')}
            className="mt-3 rounded-md px-3 py-1.5 font-display text-xs text-fg-base ring-1 ring-edge-2 transition-colors hover:bg-surface-2"
          >
            Clear the filter
          </button>
        </div>
      )}
    </>
  );
}

interface RowProps {
  id: ActionId;
  capturing: boolean;
  overrides: Partial<Record<ActionId, KeyBinding | null>>;
  onStartCapture: () => void;
  onCapture: (binding: KeyBinding) => void;
  onCancel: () => void;
  onClearBinding: () => void;
  onReset: () => void;
}

function ShortcutRow({
  id,
  capturing,
  overrides,
  onStartCapture,
  onCapture,
  onCancel,
  onReset,
  onClearBinding,
}: RowProps) {
  const meta = ACTION_META[id];
  const binding = currentBinding(id, overrides);
  const isCustom = overrides[id] !== undefined;
  const captureRef = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState<KeyBinding | null>(null);
  const [conflict, setConflict] = useState<ActionId | null>(null);

  useEffect(() => {
    if (!capturing) {
      setPending(null);
      setConflict(null);
      return;
    }
    captureRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        onCancel();
        return;
      }
      const next = bindingFromEvent(e);
      if (!next) return;
      setPending(next);
      const conf = findConflict(next, id);
      setConflict(conf);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [capturing, id, onCancel]);

  return (
    <div
      className={cn(
        'group flex items-center justify-between gap-6 px-4 py-3 transition-colors',
        capturing ? 'bg-accent-soft' : 'hover:bg-surface-2',
      )}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="font-display text-sm tracking-tight text-fg-base">{meta.label}</span>
          {isCustom && (
            <span
              className="rounded bg-accent/20 px-1.5 py-px font-display text-2xs text-accent-bright"
              title="Changed from the default"
            >
              custom
            </span>
          )}
        </div>
        <p className="mt-0.5 max-w-[46ch] truncate font-display text-xs text-fg-subtle">
          {meta.description}
        </p>
      </div>

      {capturing ? (
        <div className="flex shrink-0 items-center gap-2">
          {conflict && (
            <span
              className="flex items-center gap-1 font-display text-2xs text-status-warn"
              title="Already bound to another action"
            >
              <AlertTriangle size={10} strokeWidth={2.1} />
              taken by {ACTION_META[conflict].label}
            </span>
          )}
          <button
            ref={captureRef}
            className="rounded-md border border-accent/40 bg-bg-base px-2.5 py-1 font-mono text-xs text-fg-base shadow-focus outline-none"
            tabIndex={-1}
          >
            {pending ? formatBinding(pending) : 'press a combo'}
          </button>
          {pending && (
            <button
              onClick={() => onCapture(pending)}
              className="flex h-6 w-6 items-center justify-center rounded-md bg-accent/20 text-accent-bright transition-colors hover:bg-accent/30"
              title="Save"
              aria-label="Save binding"
            >
              <Check size={11} strokeWidth={2.2} />
            </button>
          )}
          <button
            onClick={onClearBinding}
            className="rounded-md px-2 py-1 font-display text-2xs text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg-base"
            title="Leave this action unbound"
          >
            Unbind
          </button>
          <button
            onClick={onCancel}
            className="rounded-md px-2 py-1 font-display text-2xs text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg-base"
          >
            Cancel
          </button>
        </div>
      ) : (
        <div className="flex shrink-0 items-center gap-1">
          {isCustom && (
            <button
              onClick={onReset}
              className="rounded-md p-1.5 text-fg-subtle opacity-0 transition-all hover:bg-surface-2 hover:text-fg-base focus-visible:opacity-100 group-hover:opacity-100"
              title="Restore the default"
              aria-label="Restore the default"
            >
              <RotateCcw size={11} strokeWidth={2.1} />
            </button>
          )}
          <button
            onClick={onStartCapture}
            className={cn(
              'rounded-md border px-2.5 py-1 font-mono text-xs transition-colors',
              binding
                ? 'border-edge-2 bg-bg-base text-fg-base hover:bg-surface-2'
                : 'border-dashed border-edge-2 text-fg-subtle hover:bg-surface-2',
            )}
            title="Change this shortcut"
          >
            {binding ? formatBinding(binding) : 'unbound'}
          </button>
        </div>
      )}
    </div>
  );
}

function currentBinding(
  id: ActionId,
  overrides: Partial<Record<ActionId, KeyBinding | null>>,
): KeyBinding | null {
  const ov = overrides[id];
  if (ov === undefined) return DEFAULT_BINDINGS[id];
  return ov;
}

// ─── Editor ───────────────────────────────────────────────

function EditorPane({
  vimMode,
  onVimModeChange,
  lsp,
  onLspChange,
  formatOnSave,
  onFormatOnSaveChange,
}: {
  vimMode: boolean;
  onVimModeChange: (on: boolean) => void;
  lsp: boolean;
  onLspChange: (on: boolean) => void;
  formatOnSave: boolean;
  onFormatOnSaveChange: (on: boolean) => void;
}) {
  return (
    <>
      <PaneHeader
        title="Editor"
        blurb="Keybindings and language intelligence for files you open in Arc."
      />

      <Group
        title="Editing"
        hint={`Multi-cursor is always on: Alt-click to drop extra cursors, ${combo('KeyD', { ctrl: true })} to select the next occurrence, Alt-drag for a rectangular selection.`}
      >
        <Rows>
          <ToggleRow
            label="Vim mode"
            hint="Modal Vim keybindings. Loads the first time you turn it on."
            checked={vimMode}
            onChange={() => onVimModeChange(!vimMode)}
          />
        </Rows>
      </Group>

      <Group
        title="Language servers"
        hint="Diagnostics, hover docs, completion, go-to-definition, references, rename and formatting from real language servers. Needs the server binaries on your PATH — typescript-language-server, rust-analyzer, pyright-langserver, gopls, clangd."
      >
        <Rows>
          <ToggleRow
            label="Enable language servers"
            hint="Connects TypeScript, JavaScript, Rust, Python, Go and C/C++ files to their server. A missing server falls back to a plain editor."
            checked={lsp}
            onChange={() => onLspChange(!lsp)}
          />
          <ToggleRow
            label="Format on save"
            hint="Runs the server's formatter before writing. Languages whose server has no formatter save unchanged."
            checked={formatOnSave}
            disabled={!lsp}
            onChange={() => onFormatOnSaveChange(!formatOnSave)}
          />
        </Rows>
      </Group>

      <Group
        title="Navigation"
        hint="Available whenever language servers are on and the file's server is running."
      >
        <Rows>
          <ShortcutHint keys={`F12 / ${MOD_PREFIX}click`} label="Go to definition" />
          <ShortcutHint keys={combo('F12', { shift: true })} label="Find all references" />
          <ShortcutHint keys="F2" label="Rename symbol" />
          <ShortcutHint keys={combo('KeyF', { shift: true, alt: true })} label="Format document" />
        </Rows>
      </Group>
    </>
  );
}

// ─── Sidebar ────────────────────────────────────────────

function SidebarSettingsPane() {
  const order = useSidebarLayout((s) => s.order);
  const hidden = useSidebarLayout((s) => s.hidden);
  const move = useSidebarLayout((s) => s.move);
  const setHidden = useSidebarLayout((s) => s.setHidden);
  const reset = useSidebarLayout((s) => s.reset);
  const showHidden = useFiles((s) => s.showHidden);
  const toggleHidden = useFiles((s) => s.toggleHidden);

  const ordered = useMemo(() => normalizeOrder(order), [order]);
  const hiddenSet = useMemo(() => new Set(hidden), [hidden]);

  return (
    <>
      <PaneHeader
        title="Sidebar"
        blurb="Which views appear in the activity rail, in what order, and what the file tree shows."
      />

      <Group
        title="Activity rail"
        hint="Reorder, show or hide the views in the left rail. Explorer is always shown."
        action={
          <button
            type="button"
            onClick={reset}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 font-display text-xs text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg-base"
          >
            <RotateCcw size={11} strokeWidth={2} />
            Reset
          </button>
        }
      >
        <Rows>
          {ordered.map((id, i) => {
            const def = SIDEBAR_VIEW_BY_ID[id];
            const Icon = def.Icon;
            const locked = id === PINNED_VIEW;
            const isHidden = !locked && hiddenSet.has(id);
            return (
              <div
                key={id}
                className={cn('flex items-center gap-3 px-4 py-2.5', isHidden && 'opacity-50')}
              >
                <Icon size={14} strokeWidth={1.9} className="shrink-0 text-fg-muted" />
                <span className="flex-1 font-display text-sm tracking-tight text-fg-base">
                  {def.label}
                </span>
                <SidebarRowBtn disabled={i === 0} onClick={() => move(id, -1)} title="Move up">
                  <ArrowUp size={13} strokeWidth={2} />
                </SidebarRowBtn>
                <SidebarRowBtn
                  disabled={i === ordered.length - 1}
                  onClick={() => move(id, 1)}
                  title="Move down"
                >
                  <ArrowDown size={13} strokeWidth={2} />
                </SidebarRowBtn>
                <SidebarRowBtn
                  disabled={locked}
                  onClick={() => setHidden(id, !isHidden)}
                  title={locked ? 'Always shown' : isHidden ? 'Show' : 'Hide'}
                >
                  {locked ? (
                    <Lock size={13} strokeWidth={2} />
                  ) : isHidden ? (
                    <EyeOff size={13} strokeWidth={2} />
                  ) : (
                    <Eye size={13} strokeWidth={2} />
                  )}
                </SidebarRowBtn>
              </div>
            );
          })}
        </Rows>
      </Group>

      <Group title="File tree">
        <Rows>
          <ToggleRow
            label="Show hidden files"
            hint="Dotfiles and other hidden entries appear in the explorer."
            checked={showHidden}
            onChange={toggleHidden}
          />
        </Rows>
      </Group>

      <Group
        title="File search"
        hint={`Folders skipped by file search (${formatBinding(getBinding('open-search'))}). Remove one to make it searchable again.`}
      >
        <SearchIgnoreEditor />
      </Group>
    </>
  );
}

function SearchIgnoreEditor() {
  const dirs = useSettings((s) => s.searchIgnoreDirs);
  const setDirs = useSettings((s) => s.setSearchIgnoreDirs);
  const [draft, setDraft] = useState('');

  const add = () => {
    const name = draft.trim().replace(/[/\\]/g, '');
    if (!name) return;
    // Case-insensitive dedupe - folder-name matching is case-insensitive.
    if (!dirs.some((d) => d.toLowerCase() === name.toLowerCase())) {
      setDirs([...dirs, name]);
    }
    setDraft('');
  };

  const remove = (name: string) => setDirs(dirs.filter((d) => d !== name));

  const isDefault =
    dirs.length === DEFAULT_SEARCH_IGNORE_DIRS.length &&
    dirs.every((d, i) => d === DEFAULT_SEARCH_IGNORE_DIRS[i]);

  return (
    <Panel className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {dirs.length === 0 && (
          <span className="font-display text-xs text-fg-subtle">
            Nothing is skipped. Search covers every folder.
          </span>
        )}
        {dirs.map((name) => (
          <span
            key={name}
            className="inline-flex items-center gap-1 rounded-md border border-edge-2 bg-bg-base py-1 pl-2.5 pr-1 font-mono text-xs text-fg-base"
          >
            {name}
            <button
              type="button"
              onClick={() => remove(name)}
              title={`Stop skipping ${name}`}
              className="grid h-4 w-4 place-items-center rounded text-fg-subtle transition-colors hover:bg-surface-2 hover:text-fg-base"
            >
              <X size={11} strokeWidth={2.2} />
            </button>
          </span>
        ))}
      </div>

      <div className="flex items-center gap-2">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
          placeholder="Folder name, e.g. coverage"
          spellCheck={false}
          autoComplete="off"
          className="w-56 rounded-md border border-edge-2 bg-bg-base px-2.5 py-1.5 font-mono text-sm text-fg-base placeholder:text-fg-subtle focus:border-accent/45 focus:outline-none"
        />
        <button
          type="button"
          onClick={add}
          disabled={!draft.trim()}
          className="inline-flex items-center gap-1.5 rounded-md border border-edge-2 px-2.5 py-1.5 font-display text-sm tracking-tight text-fg-base transition-colors hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Plus size={13} strokeWidth={2} />
          Add
        </button>
        {!isDefault && (
          <button
            type="button"
            onClick={() => setDirs([...DEFAULT_SEARCH_IGNORE_DIRS])}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 font-display text-xs text-fg-muted transition-colors hover:text-fg-base"
          >
            <RotateCcw size={12} strokeWidth={2} />
            Reset list
          </button>
        )}
      </div>
    </Panel>
  );
}

function SidebarRowBtn({
  children,
  onClick,
  disabled,
  title,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      className="flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg-base disabled:opacity-25 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}

// ─── Terminal ───────────────────────────────────────────

function TerminalPane({
  shells,
  defaultShell,
  onPickShell,
  notifyLongCommands,
  notifyThresholdSecs,
  notifySound,
  onNotifyLongCommandsChange,
  onNotifyThresholdChange,
  onNotifySoundChange,
  showMore,
}: {
  shells: ShellInfo[] | null;
  defaultShell: string | null;
  onPickShell: (shell: string | null) => void;
  notifyLongCommands: boolean;
  notifyThresholdSecs: number;
  notifySound: boolean;
  onNotifyLongCommandsChange: (on: boolean) => void;
  onNotifyThresholdChange: (secs: number) => void;
  onNotifySoundChange: (on: boolean) => void;
  /** Start with "More terminal options" open (a search result inside it). */
  showMore: boolean;
}) {
  return (
    <>
      <PaneHeader
        title="Terminal"
        blurb="Which shell new tabs open with, the profiles you can pick from, and what happens when a command finishes."
      />

      <ShellPicker shells={shells} defaultShell={defaultShell} onPick={onPickShell} />

      <Group
        title="Agent tabs"
        hint="Tabs that were running an agent CLI when Arc closed. Claude Code, Codex, OpenCode and Aider pick up their last conversation; other agents start fresh."
      >
        <RelaunchAgentsRow />
      </Group>

      <Group
        title="Notifications"
        hint="Tells you when a long command finishes while Arc is in the background. Works with most shells. If you're never notified, your shell isn't reporting when commands finish."
      >
        <Rows>
          <ToggleRow
            label="Notify when a long command finishes"
            hint="Only fires while the window is in the background."
            checked={notifyLongCommands}
            onChange={() => onNotifyLongCommandsChange(!notifyLongCommands)}
          />
          <Row
            label="Notify after"
            hint="How long a command has to run before it is worth telling you about."
            disabled={!notifyLongCommands}
            control={
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min={5}
                  max={3600}
                  value={notifyThresholdSecs}
                  onChange={(e) => onNotifyThresholdChange(Number(e.target.value))}
                  aria-label="Notification threshold in seconds"
                  className="w-16 text-right tabular-nums"
                />
                <span className="font-display text-xs text-fg-subtle">seconds</span>
              </div>
            }
          />
          <ToggleRow
            label="Play a sound"
            hint="Uses your OS notification sound."
            checked={notifySound}
            disabled={!notifyLongCommands}
            onChange={() => onNotifySoundChange(!notifySound)}
          />
        </Rows>
      </Group>

      <Disclosure label="More terminal options" defaultOpen={showMore}>
        <TerminalProfilesSection />
        <HighlightRulesSection />
        <Group
          title="Background terminals"
          hint="Terminals reattach where you left them — an agent mid-conversation included. A tab you close ends its shell; quitting Arc does not."
        >
          <BackgroundTerminalsRows />
        </Group>
      </Disclosure>
    </>
  );
}

/** A collapsed section for settings most people never touch. Open state is
 *  local: it isn't worth persisting. */
function Disclosure({
  label,
  defaultOpen = false,
  children,
}: {
  label: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="mt-10">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="-mx-2 flex items-center gap-1.5 rounded-md px-2 py-1 font-display text-sm font-medium text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg-base"
      >
        <ChevronRight
          size={13}
          strokeWidth={2.1}
          className={cn('transition-transform duration-150', open && 'rotate-90')}
        />
        {label}
      </button>
      {open && <div className="mt-6">{children}</div>}
    </section>
  );
}

function RelaunchAgentsRow() {
  const on = useSettings((s) => s.relaunchAgentTabs);
  const setOn = useSettings((s) => s.setRelaunchAgentTabs);
  return (
    <Rows>
      <ToggleRow
        label="Relaunch agents on startup"
        hint="Off: those tabs come back as a plain shell in the same folder."
        checked={on}
        onChange={() => setOn(!on)}
      />
    </Rows>
  );
}

/** The persistent-terminals switch, and what is running in the background
 *  host right now — including sessions left over from before the switch was
 *  turned off, which "End all" is the way to get rid of. */
function BackgroundTerminalsRows() {
  const on = useSettings((s) => s.persistentTerminals);
  const setOn = useSettings((s) => s.setPersistentTerminals);
  // null while loading. A list error means the host can't be listed (another
  // Arc version holds it — End all still works).
  const [running, setRunning] = useState<number | null>(null);
  const [listError, setListError] = useState<unknown>(null);
  const [ending, setEnding] = useState(false);
  const refresh = () => {
    if (!isTauri) return;
    ptyHostList().then(
      (ids) => {
        setRunning(ids.length);
        setListError(null);
      },
      (err) => setListError(err ?? 'Unknown error'),
    );
  };
  useEffect(refresh, []);
  const sessions = (n: number) => `${n} session${n === 1 ? '' : 's'}`;
  const endAll = async () => {
    if (running) {
      const ok = await askConfirm({
        title: `End ${sessions(running)}?`,
        body: 'This stops the running shells and anything in them, including agents.',
        confirmLabel: `End ${sessions(running)}`,
        destructive: true,
      });
      if (!ok) return;
    }
    setEnding(true);
    try {
      await ptyHostEndAll();
    } catch (err) {
      toastError(`Couldn't end background sessions. ${friendlyError(err).message}`);
    } finally {
      setEnding(false);
      refresh();
    }
  };
  return (
    <Rows>
      <ToggleRow
        label="Keep terminals running after Arc closes"
        hint="Applies to new local terminals. Their shells, and whatever runs in them, keep running and using memory and CPU in the background until you close the tab or end them here."
        checked={on}
        onChange={() => setOn(!on)}
      />
      <Row
        label={
          running === null ? 'Running background sessions' : `Running background sessions: ${running}`
        }
        control={
          <Button
            size="sm"
            onClick={() => void endAll()}
            // With a list error the count is unknown, but ending still works.
            disabled={ending || running === 0 || (running === null && !listError)}
          >
            {ending ? 'Ending…' : running ? `End ${sessions(running)}` : 'End all'}
          </Button>
        }
      />
      {listError != null && (
        <div className="px-4 py-3">
          <ErrorNote error={listError} />
        </div>
      )}
    </Rows>
  );
}

/**
 * Patterns that tint matching terminal output and can notify — "ERROR",
 * "listening on :3000". Edits apply to open terminals straight away; a rule
 * only sees output printed after it exists.
 */
/** A rule's colour is user data for `<input type="color">`, which only takes
 *  hex, so it can't be a token. This is the status-err value. */
const DEFAULT_RULE_COLOR = '#ff5252';

function HighlightRulesSection() {
  const rules = useSettings((s) => s.highlightRules);
  const setRules = useSettings((s) => s.setHighlightRules);
  const update = (id: string, patch: Partial<HighlightRule>) =>
    setRules(rules.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const add = () =>
    setRules([
      ...rules,
      { id: `hl-${Date.now().toString(36)}`, pattern: '', color: DEFAULT_RULE_COLOR, notify: false, enabled: true },
    ]);
  const input =
    'min-w-0 flex-1 rounded-md border border-edge-2 bg-bg-base px-2 py-1 font-mono text-sm text-fg-base focus:border-accent/45 focus:outline-none';
  return (
    <Group
      title="Highlight rules"
      hint="Regular expressions, case-insensitive, matched per output line. The first rule that matches colours the line; turn on the bell to be notified too."
      action={
        <button
          onClick={add}
          className="flex items-center gap-1 rounded-md px-2 py-1 font-display text-xs text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg-base"
        >
          <Plus size={11} strokeWidth={2.2} /> Add rule
        </button>
      }
    >
      <Panel className="space-y-2">
        {rules.length === 0 && <p className="font-display text-xs text-fg-subtle">No rules yet.</p>}
        {rules.map((r) => {
          const valid = isValidPattern(r.pattern);
          return (
            <div key={r.id} className="flex items-center gap-2">
              <Switch
                checked={r.enabled}
                onChange={() => update(r.id, { enabled: !r.enabled })}
                ariaLabel="Rule enabled"
              />
              <input
                value={r.pattern}
                onChange={(e) => update(r.id, { pattern: e.target.value })}
                placeholder="error|failed"
                aria-label="Pattern"
                aria-invalid={!valid}
                className={cn(input, !valid && 'border-status-err/60')}
              />
              <input
                type="color"
                value={r.color}
                onChange={(e) => update(r.id, { color: e.target.value })}
                aria-label="Highlight colour"
                className="h-7 w-8 shrink-0 cursor-pointer rounded border border-edge-2 bg-transparent"
              />
              <button
                onClick={() => update(r.id, { notify: !r.notify })}
                title={r.notify ? 'Notifies on match' : 'Highlight only'}
                aria-label="Notify on match"
                aria-pressed={r.notify}
                className={cn(
                  'rounded-md p-1.5 transition-colors hover:bg-surface-2',
                  r.notify ? 'text-accent-bright' : 'text-fg-subtle',
                )}
              >
                <Bell size={12} strokeWidth={2.1} />
              </button>
              <button
                onClick={() => setRules(rules.filter((x) => x.id !== r.id))}
                title="Delete rule"
                aria-label="Delete rule"
                className="rounded-md p-1.5 text-fg-subtle transition-colors hover:bg-surface-2 hover:text-fg-base"
              >
                <Trash2 size={12} strokeWidth={2.1} />
              </button>
            </div>
          );
        })}
      </Panel>
    </Group>
  );
}

/** API key + model for the ⌘K command bar. The key goes to the OS credential
 *  vault, never to SQLite, so it is write-only here: we can tell whether one
 *  exists, and replace or clear it, but never show it back. */
function AiCommandSettings() {
  const aiModel = useSettings((s) => s.aiModel);
  const setAiModel = useSettings((s) => s.setAiModel);
  const [model, setModel] = useState(aiModel);
  const [key, setKey] = useState('');
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => setModel(aiModel), [aiModel]);

  useEffect(() => {
    if (!isTauri) return;
    void secretGet(ANTHROPIC_KEY_SECRET)
      .then((v) => setHasKey(Boolean(v)))
      .catch(() => setHasKey(false));
  }, []);

  const saveKey = async () => {
    const trimmed = key.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      await secretSet(ANTHROPIC_KEY_SECRET, trimmed);
      setHasKey(true);
      // Never hold the secret in component state longer than the call needs.
      setKey('');
    } catch (err) {
      console.error('[ai] storing API key failed:', err);
      toastError(`Couldn't save the API key. ${friendlyError(err).message}`);
    } finally {
      setBusy(false);
    }
  };

  const clearKey = async () => {
    setBusy(true);
    try {
      await secretDelete(ANTHROPIC_KEY_SECRET);
      setHasKey(false);
    } catch (err) {
      console.error('[ai] clearing API key failed:', err);
      toastError(`Couldn't remove the API key. ${friendlyError(err).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel className="space-y-4">
      <label className="block">
        <span className="font-display text-sm tracking-tight text-fg-base">Anthropic API key</span>
        <span className="mt-0.5 block font-display text-xs leading-relaxed text-fg-subtle">
          {hasKey
            ? 'A key is stored in your OS credential vault. Paste a new one to replace it.'
            : 'Goes to your OS credential vault — Keychain, Credential Manager or secret-service — not to Arc’s database.'}
        </span>
        <div className="mt-2 flex items-center gap-2">
          <Input
            mono
            type="password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void saveKey();
            }}
            placeholder={hasKey ? '••••••••••••••••' : 'sk-ant-…'}
            className="flex-1"
          />
          <Button variant="primary" onClick={() => void saveKey()} disabled={!key.trim() || busy}>
            Save
          </Button>
          {hasKey && (
            <Button variant="ghost" onClick={() => void clearKey()} disabled={busy}>
              Clear
            </Button>
          )}
        </div>
      </label>

      <label className="block">
        <span className="font-display text-sm tracking-tight text-fg-base">Model</span>
        <span className="mt-0.5 block font-display text-xs leading-relaxed text-fg-subtle">
          Any Claude model id. <code className="font-mono">claude-haiku-4-5</code> is the cheapest
          and quickest; the default trades a little latency for better commands.
        </span>
        <Input
          mono
          value={model}
          onChange={(e) => setModel(e.target.value)}
          onBlur={() => setAiModel(model)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') setAiModel(model);
          }}
          placeholder={DEFAULT_AI_MODEL}
          className="mt-2 w-full"
        />
      </label>
    </Panel>
  );
}

function ShellPicker({
  shells,
  defaultShell,
  onPick,
}: {
  shells: ShellInfo[] | null;
  defaultShell: string | null;
  onPick: (shell: string | null) => void;
}) {
  const matchesKnown = defaultShell !== null && (shells ?? []).some((s) => s.path === defaultShell);
  const showCustom = defaultShell !== null && !matchesKnown;
  const [customPath, setCustomPath] = useState(showCustom ? defaultShell : '');

  return (
    <Group
      title="Shell"
      hint="Used for terminal tabs you open from now on. Running tabs keep whatever they started with."
    >
      <Rows>
        <ShellRow
          active={defaultShell === null}
          onClick={() => onPick(null)}
          label="System default"
          subtitle={
            shells?.find((s) => s.is_default)?.path ?? 'COMSPEC on Windows, $SHELL elsewhere'
          }
        />

        {shells === null && isTauri && (
          <p className="px-4 py-3 font-display text-xs text-fg-subtle">
            Looking for installed shells…
          </p>
        )}

        {(shells ?? []).map((s) => (
          <ShellRow
            key={s.path}
            active={defaultShell === s.path}
            onClick={() => onPick(s.path)}
            label={s.label}
            subtitle={s.path}
          />
        ))}

        <div className={cn('px-4 py-3', showCustom && 'bg-accent-soft')}>
          <div className="font-display text-sm tracking-tight text-fg-base">Something else</div>
          <input
            value={customPath}
            onChange={(e) => {
              const v = e.target.value;
              setCustomPath(v);
              if (v.trim().length > 0) onPick(v.trim());
              else if (showCustom) onPick(null);
            }}
            aria-label="Custom shell path"
            placeholder={
              navigator.platform.toLowerCase().includes('win')
                ? 'C:\\Program Files\\…\\shell.exe'
                : '/usr/local/bin/fish'
            }
            className="mt-1 w-full bg-transparent font-mono text-xs text-fg-base placeholder:text-fg-subtle focus:outline-none"
            autoComplete="off"
            spellCheck={false}
          />
        </div>
      </Rows>
    </Group>
  );
}

function ShellRow({
  active,
  onClick,
  label,
  subtitle,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  subtitle: string;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'flex w-full items-center justify-between gap-4 px-4 py-3 text-left transition-colors duration-150 ease-apple',
        active ? 'bg-accent-soft' : 'hover:bg-surface-2',
      )}
    >
      <span className="flex items-center gap-2 font-display text-sm tracking-tight text-fg-base">
        {active && <Check size={12} strokeWidth={2.4} className="shrink-0 text-accent-bright" />}
        {label}
      </span>
      <span className="min-w-0 truncate font-mono text-2xs text-fg-subtle">{subtitle}</span>
    </button>
  );
}

// ─── About ─────────────────────────────────────────────────────────────────

/** Fallback for the browser-only build, where `getAppVersion()` has no
 *  Tauri bridge to ask. The real number comes from tauri.conf.json. */
const APP_VERSION_FALLBACK = '0.2.0';
const REPO_URL = 'https://github.com/vedantnimbarte/Arc';

function SecretsPane() {
  const [names, setNames] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const load = async () => {
    try {
      setNames(await secretList());
    } catch (e) {
      setError(e ?? 'Unknown error');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const add = async () => {
    const n = name.trim();
    if (!n || !value) return;
    setBusy(true);
    setError(null);
    try {
      await secretSet(n, value);
      setName('');
      setValue('');
      await load();
    } catch (e) {
      setError(e ?? 'Unknown error');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (n: string) => {
    const ok = await askConfirm({
      title: 'Remove this secret?',
      body: "It's deleted from your system keychain and can't be recovered.",
      confirmLabel: 'Remove',
      destructive: true,
    });
    if (!ok) return;
    setError(null);
    try {
      await secretDelete(n);
      await load();
    } catch (e) {
      setError(e ?? 'Unknown error');
    }
  };

  return (
    <>
      <PaneHeader
        title="Secrets"
        blurb="Values Arc can hand to terminals and agents without them living in a file. Stored in your OS credential vault, never on disk in plaintext."
      />

      {!isTauri ? (
        <Panel>
          <p className="font-display text-sm text-fg-muted">
            The secrets vault needs the desktop app.
          </p>
        </Panel>
      ) : (
        <>
          <Group
            title="Add a secret"
            hint="The value is written straight to the vault. It is never shown again — only the name is."
          >
            <Panel className="space-y-2.5">
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  mono
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Name, e.g. GITHUB_TOKEN"
                  aria-label="Secret name"
                  className="flex-1"
                />
                <Input
                  mono
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void add();
                    }
                  }}
                  placeholder="Value"
                  aria-label="Secret value"
                  type="password"
                  className="flex-1"
                />
                <Button
                  variant="primary"
                  icon={Plus}
                  onClick={() => void add()}
                  disabled={busy || !name.trim() || !value}
                >
                  Save
                </Button>
              </div>
              {error != null && <ErrorNote error={error} onDismiss={() => setError(null)} />}
            </Panel>
          </Group>

          <Group title="Stored">
            {loading ? (
              <Panel>
                <p className="font-display text-sm text-fg-subtle">Loading…</p>
              </Panel>
            ) : names.length === 0 ? (
              <Panel>
                <p className="font-display text-sm text-fg-muted">
                  No secrets yet. Add one above and it becomes available to your terminals and
                  agents.
                </p>
              </Panel>
            ) : (
              <Rows>
                {names.map((n) => (
                  <div key={n} className="group flex items-center justify-between px-4 py-2.5">
                    <span className="flex items-center gap-2.5 font-mono text-sm text-fg-base">
                      <Lock size={12} className="text-fg-subtle" />
                      {n}
                    </span>
                    <button
                      type="button"
                      onClick={() => void remove(n)}
                      className="rounded-md px-2 py-1 font-display text-xs text-fg-subtle opacity-0 transition-all hover:bg-surface-2 hover:text-status-err focus:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </Rows>
            )}
          </Group>
        </>
      )}
    </>
  );
}

function AboutPane() {
  const [version, setVersion] = useState(APP_VERSION_FALLBACK);

  useEffect(() => {
    void getAppVersion().then((v) => {
      if (v) setVersion(v);
    });
  }, []);

  const openExternal = (url: string) => {
    if (typeof window !== 'undefined') {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <>
      {/* The one place in Settings that gets to be a composition rather than a
          list. It is the only pane you visit to look rather than to change
          something. */}
      <div className="mb-10 flex items-center gap-5">
        <img
          src="/arc-logo.png"
          alt=""
          className="h-20 w-20 shrink-0 rounded-2xl"
          draggable={false}
        />
        <div className="min-w-0">
          <h2 className="font-display text-2xl font-semibold tracking-tight text-fg-base">Arc</h2>
          <p className="mt-0.5 font-display text-sm text-fg-muted">
            AI-native terminal and agent runtime
          </p>
          <p className="mt-2 font-display text-xs text-fg-subtle">
            Version {version} · {detectPlatform()}
          </p>
        </div>
      </div>

      <Group title="Build">
        <Rows>
          <AboutRow label="Engine" value="Tauri 2, React, CodeMirror 6, xterm.js" />
          <AboutRow label="License" value="MIT" />
          <AboutRow label="Authors" value="Arc contributors" />
        </Rows>
      </Group>

      <UpdatesCard />

      <DiagnosticsCard />
      <SettingsBackupCard />

      <Group title="Project">
        <Rows>
          <LinkRow icon={Github} label="Source on GitHub" onClick={() => openExternal(REPO_URL)} />
          <LinkRow
            icon={AlertTriangle}
            label="Report an issue"
            onClick={() => openExternal(`${REPO_URL}/issues`)}
          />
        </Rows>
      </Group>

      <p className="mt-8 font-display text-2xs text-fg-subtle">
        © 2026 Arc contributors. Released under the MIT license.
      </p>
    </>
  );
}

/** A row that leaves Arc. The arrow is the affordance, so the label stays a
 *  plain noun phrase rather than growing an imperative it does not need. */
function LinkRow({
  icon: Icon,
  label,
  onClick,
}: {
  icon: typeof Github;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="flex w-full items-center justify-between px-4 py-3 text-left transition-colors hover:bg-surface-2"
    >
      <span className="flex items-center gap-2.5 font-display text-sm tracking-tight text-fg-base">
        <Icon size={13} strokeWidth={2} className="text-fg-muted" />
        {label}
      </span>
      <ExternalLink size={12} strokeWidth={2} className="text-fg-subtle" />
    </button>
  );
}

/** Manual update check + the auto-check preference. The launch-time check
 *  and its corner card live in `UpdateToast`; this is the "I'll decide when"
 *  path and the only entry point when auto-check is off. */
function UpdatesCard() {
  const autoUpdateCheck = useSettings((s) => s.autoUpdateCheck);
  const setAutoUpdateCheck = useSettings((s) => s.setAutoUpdateCheck);
  const [status, setStatus] = useState<'idle' | 'checking' | 'current' | 'found'>('idle');
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const onCheck = async () => {
    setStatus('checking');
    setError(null);
    const found = await checkForUpdate();
    setUpdate(found);
    setStatus(found ? 'found' : 'current');
  };

  const onInstall = async () => {
    setError(null);
    setProgress(0);
    try {
      // Resolves into a relaunch, so there is normally no "after" here.
      await installUpdate(setProgress);
    } catch (err) {
      setProgress(null);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const installing = progress !== null;

  return (
    <Group
      title="Updates"
      hint={
        error
          ? `Update failed: ${error}`
          : status === 'checking'
            ? 'Checking…'
            : status === 'current'
              ? 'You are on the latest version.'
              : status === 'found' && update
                ? `Version ${update.version} is ready. Arc restarts to finish installing.`
                : 'Downloads are signature-checked before they install.'
      }
      action={
        <button
          onClick={() => void (status === 'found' ? onInstall() : onCheck())}
          disabled={status === 'checking' || installing}
          className="flex shrink-0 items-center gap-1.5 rounded-md border border-edge-2 px-3 py-1.5 font-display text-xs font-medium text-fg-base transition-colors hover:bg-surface-2 disabled:opacity-60"
        >
          {(status === 'checking' || installing) && (
            <Loader2 size={11} strokeWidth={2.2} className="animate-spin text-fg-muted" />
          )}
          {status === 'found' && !installing && (
            <ArrowUpCircle size={11} strokeWidth={2.2} className="text-accent" />
          )}
          {installing ? `${progress}%` : status === 'found' ? 'Install and restart' : 'Check now'}
        </button>
      }
    >
      <Rows>
        <ToggleRow
          label="Check for updates on launch"
          hint="Offers a new version in the corner when one ships. Off means Arc never contacts the update endpoint on its own."
          checked={autoUpdateCheck}
          onChange={() => setAutoUpdateCheck(!autoUpdateCheck)}
        />
      </Rows>
    </Group>
  );
}

/**
 * Crash log surface. Arc's Rust side writes every panic to
 * `<data_dir>/arc/crash.log`; without this the file exists but nobody ever
 * finds it, and a bug report arrives as "it crashed".
 *
 * Quiet by design: with an empty log this is a single Copy button. It only
 * grows a warning row once there is actually something to report.
 */
function DiagnosticsCard() {
  const [summary, setSummary] = useState<DiagnosticsSummary | null>(null);

  const refresh = () => {
    void diagnosticsSummary().then(setSummary);
  };
  useEffect(refresh, []);

  const copy = () => {
    void diagnosticsCollect().then(
      (text) => copyText(text, 'Diagnostics'),
      () => copyText('(diagnostics unavailable)', 'Diagnostics'),
    );
  };

  const save = async () => {
    try {
      const path = await fsPickSaveFile('arc-diagnostics.txt');
      if (!path) return;
      await fsWriteFile(path, await diagnosticsCollect());
      toast('Diagnostics saved');
    } catch (err) {
      toastError(`Couldn't save diagnostics. ${friendlyError(err).message}`);
    }
  };

  const clear = async () => {
    const ok = await askConfirm({
      title: 'Delete the crash log?',
      body: "The recorded crashes are removed and can't be recovered.",
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (ok) void diagnosticsClear().then(refresh);
  };

  const crashes = summary?.crash_count ?? 0;

  return (
    <Group
      title="Diagnostics"
      hint={
        crashes > 0
          ? 'Paste this into a GitHub issue. It carries the version, the platform and the tail of the crash log.'
          : 'No crashes recorded. Copy this anyway when reporting a bug — it carries the version and platform.'
      }
    >
      <Panel className="space-y-3">
        {crashes > 0 && summary?.last_crash_at != null && (
          <p className="flex items-center gap-1.5 font-display text-xs text-status-warn">
            <AlertTriangle size={11} strokeWidth={2.1} />
            {crashes} crash{crashes === 1 ? '' : 'es'} logged, last on{' '}
            {new Date(summary.last_crash_at).toLocaleString()}
          </p>
        )}
        <div className="flex gap-2">
          <button
            onClick={copy}
            className="flex flex-1 items-center justify-center gap-2 rounded-md border border-edge-2 px-3 py-2 font-display text-sm tracking-tight text-fg-base transition-colors hover:bg-surface-2"
          >
            <ClipboardCopy size={12} strokeWidth={2.1} className="text-fg-muted" />
            Copy diagnostics
          </button>
          <button
            onClick={() => void save()}
            title="Save diagnostics to a file"
            aria-label="Save diagnostics to a file"
            className="rounded-md border border-edge-2 px-3 py-2 text-fg-subtle transition-colors hover:bg-surface-2 hover:text-fg-base"
          >
            <Download size={12} strokeWidth={2.1} />
          </button>
          {summary?.log_path && (
            <button
              onClick={() => void fsReveal(summary.log_path!).catch(() => {})}
              title="Show the log folder"
              aria-label="Show the log folder"
              className="rounded-md border border-edge-2 px-3 py-2 text-fg-subtle transition-colors hover:bg-surface-2 hover:text-fg-base"
            >
              <FolderOpen size={12} strokeWidth={2.1} />
            </button>
          )}
          {crashes > 0 && (
            <button
              onClick={() => void clear()}
              title="Delete the crash log"
              aria-label="Delete the crash log"
              className="rounded-md border border-edge-2 px-3 py-2 text-fg-subtle transition-colors hover:bg-surface-2 hover:text-fg-base"
            >
              <Trash2 size={12} strokeWidth={2.1} />
            </button>
          )}
        </div>
        {summary?.log_path && (
          <p className="break-all font-mono text-2xs text-fg-subtle">{summary.log_path}</p>
        )}
      </Panel>
    </Group>
  );
}

/**
 * Move preferences between machines. The file is plain JSON of the same shape
 * SQLite stores, and import runs it through the same validation — so a
 * hand-edited or older export can't put the app in a bad state. Secrets
 * (API keys, tokens) live in the OS vault and are never in it.
 */
function SettingsBackupCard() {
  const exportNow = async () => {
    try {
      const path = await fsPickSaveFile('arc-settings.json');
      if (!path) return;
      await fsWriteFile(path, exportSettingsJson());
      toast('Settings exported');
    } catch (err) {
      toastError(`Couldn't export settings. ${friendlyError(err).message}`);
    }
  };
  const importNow = async () => {
    try {
      const [path] = await fsPickFiles(null);
      if (!path) return;
      const ok = await askConfirm({
        title: 'Replace your settings with the imported file?',
        body: 'Every setting in the file overwrites yours.',
        confirmLabel: 'Replace settings',
        destructive: true,
      });
      if (!ok) return;
      importSettingsJson(await fsReadFile(path));
      await flushSettingsSave();
      toast('Settings imported');
    } catch (err) {
      toastError(`Couldn't import settings. ${friendlyError(err).message}`);
    }
  };
  const btn =
    'flex flex-1 items-center justify-center gap-2 rounded-md border border-edge-2 px-3 py-2 font-display text-sm tracking-tight text-fg-base transition-colors hover:bg-surface-2';
  return (
    <Group
      title="Settings backup"
      hint="Export your preferences to a file, or import one from another machine. API keys and tokens stay in the OS vault and are not included."
    >
      <Panel>
        <div className="flex gap-2">
          <button onClick={() => void exportNow()} className={btn}>
            <Download size={12} strokeWidth={2.1} className="text-fg-muted" />
            Export settings
          </button>
          <button onClick={() => void importNow()} className={btn}>
            <Upload size={12} strokeWidth={2.1} className="text-fg-muted" />
            Import settings
          </button>
        </div>
      </Panel>
    </Group>
  );
}

function AboutRow({ label, value }: { label: string; value: string }) {
  return (
    <Row
      label={label}
      control={<span className="font-display text-sm text-fg-muted">{value}</span>}
    />
  );
}

function detectPlatform(): string {
  if (typeof navigator === 'undefined') return 'unknown';
  const p = navigator.platform.toLowerCase();
  if (p.includes('win')) return 'Windows';
  if (p.includes('mac')) return 'macOS';
  if (p.includes('linux')) return 'Linux';
  return navigator.platform;
}

// ─── primitives ────────────────────────────────────────────────────────────

/** Wingman is an optional coding-agent daemon Arc talks to over HTTP/SSE.
 *  The connection form lives in its own component so the settings window and
 *  any future onboarding flow can share it. */
function WingmanPane() {
  return (
    <>
      <PaneHeader
        title="Wingman"
        blurb="Wingman is a terminal coding agent. Point Arc at a running daemon to get the agent panel and the pilot board. Arc works fully without it."
      />
      <Group
        title="Connection"
        hint="Start the daemon with `wingman serve`, then give Arc its address."
      >
        <Panel>
          <WingmanSettings />
        </Panel>
      </Group>
    </>
  );
}

/** Claude Code needs no connection - Arc spawns the user's own CLI, which
 *  already holds their login. What Settings owns is the blast radius: how much
 *  Claude may do unattended, and how much it may spend doing it. */
function ClaudePane({ showUsage }: { showUsage: boolean }) {
  return (
    <>
      <PaneHeader
        title="Claude Code"
        blurb="Arc drives your installed claude CLI to give it a chat panel with reviewable edits. Nothing to connect and no key to store — it uses your existing login. Arc works fully without it."
      />
      <Group
        title="Permissions and spending"
        hint="How much Claude may do on its own, and how much it may spend doing it."
      >
        <Panel>
          <ClaudeSettings />
        </Panel>
      </Group>

      <Disclosure label="Usage commands" defaultOpen={showUsage}>
        <UsageSection />
      </Disclosure>
    </>
  );
}

/** The ⌘K command bar's key and model. Lived under Terminal, where nobody
 *  looking for "the AI key" found it. */
function AiPane() {
  const binding = getBinding('ai-command');
  return (
    <>
      <PaneHeader
        title="Command bar AI"
        blurb={
          binding
            ? `Press ${formatBinding(binding)} in a terminal and describe a command; Arc writes it on the prompt for you to check.`
            : 'Give the command bar a shortcut in Shortcuts, press it in a terminal and describe a command; Arc writes it on the prompt for you to check.'
        }
      />
      <Group
        title="Command suggestions"
        hint="Nothing runs until you press Enter yourself."
      >
        <AiCommandSettings />
      </Group>
    </>
  );
}

/**
 * The status bar's usage popup reads from here: a name plus a shell command
 * line that prints an agent's token/credit usage. Arc runs the command as-is
 * and parses whatever JSON comes back (or shows it raw) — there's no usage
 * API of Arc's own, so this pane is entirely "what command do I run".
 */
function UsageSection() {
  const agents = useSettings((s) => s.usageAgents);
  const setAgents = useSettings((s) => s.setUsageAgents);

  const patch = (id: string, fields: Partial<UsageAgent>) =>
    setAgents(agents.map((a) => (a.id === id ? { ...a, ...fields } : a)));

  const add = () =>
    setAgents([
      ...agents,
      {
        id: `usage-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: '',
        command: '',
      },
    ]);

  const remove = (id: string) => setAgents(agents.filter((a) => a.id !== id));

  return (
    <>
      <Group
        title="Usage commands"
        hint="Commands that print an agent's token or credit usage, run in your workspace's shell when you open or refresh the status bar's usage popup. For Claude agents, Arc also shows your plan limits using Claude Code's sign-in. Each command runs as-is; an empty list hides the status bar item."
        action={
          <button
            onClick={add}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 font-display text-xs text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg-base"
          >
            <Plus size={11} strokeWidth={2.2} />
            Add agent
          </button>
        }
      >
        {agents.length === 0 ? (
          <Panel>
            <p className="font-display text-sm text-fg-muted">
              No agents yet. Add one — for Claude,{' '}
              <code className="font-mono text-xs">{DEFAULT_USAGE_AGENTS[0]!.command}</code> is a
              good start.
            </p>
          </Panel>
        ) : (
          <div className="space-y-2.5">
            {agents.map((a) => (
              <Panel key={a.id} className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <Input
                    value={a.name}
                    onChange={(e) => patch(a.id, { name: e.target.value })}
                    placeholder="Name"
                    aria-label="Agent name"
                    className="flex-1"
                  />
                  <button
                    onClick={() => remove(a.id)}
                    title="Delete agent"
                    aria-label={`Delete ${a.name || 'agent'}`}
                    className="rounded-md p-1.5 text-fg-subtle transition-colors hover:bg-surface-2 hover:text-status-err"
                  >
                    <Trash2 size={12} strokeWidth={2.1} />
                  </button>
                </div>
                <Input
                  mono
                  value={a.command}
                  onChange={(e) => patch(a.id, { command: e.target.value })}
                  placeholder="Command, e.g. npx ccusage@latest --json"
                  aria-label="Usage command"
                  className="w-full"
                />
              </Panel>
            ))}
          </div>
        )}
      </Group>
    </>
  );
}

/**
 * Terminal profile editor.
 *
 * A profile is a named (shell, args, cwd, env) set that ⌘K can open a
 * terminal with. The single-shell setting above it stays the fallback, so an
 * install that never defines a profile behaves exactly as it did before.
 *
 * Edits write straight through to the store on every keystroke — settings
 * already persist on a debounce, and a local draft plus an explicit save
 * would only add a state to get out of sync.
 */
function TerminalProfilesSection() {
  const profiles = useSettings((s) => s.terminalProfiles);
  const defaultProfileId = useSettings((s) => s.defaultProfileId);
  const setProfiles = useSettings((s) => s.setTerminalProfiles);
  const setDefaultProfileId = useSettings((s) => s.setDefaultProfileId);

  const patch = (id: string, fields: Partial<TerminalProfile>) =>
    setProfiles(profiles.map((p) => (p.id === id ? { ...p, ...fields } : p)));

  const add = () =>
    setProfiles([
      ...profiles,
      {
        id: `prof-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: `Profile ${profiles.length + 1}`,
        shell: '',
      },
    ]);

  const remove = (id: string) => setProfiles(profiles.filter((p) => p.id !== id));

  const fieldCls =
    'min-w-0 rounded-md border border-edge-2 bg-bg-base px-2.5 py-1.5 font-mono text-xs text-fg-base placeholder:text-fg-subtle outline-none focus:border-accent/45';

  return (
    <Group
      title="Profiles"
      hint={
        'Each profile opens from the command palette as “New terminal: name”. Leave the shell empty to use the one above. Arguments are space-separated — quote anything containing a space.'
      }
      action={
        <button
          onClick={add}
          className="flex items-center gap-1.5 rounded-md px-2 py-1 font-display text-xs text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg-base"
        >
          <Plus size={11} strokeWidth={2.2} />
          Add profile
        </button>
      }
    >
      {profiles.length === 0 ? (
        <Panel>
          <p className="font-display text-sm text-fg-muted">
            No profiles yet. Add one to open a terminal with a particular shell, arguments and
            working directory in a single command.
          </p>
        </Panel>
      ) : (
        <div className="space-y-2.5">
          {profiles.map((p) => (
            <Panel key={p.id} className="space-y-2.5">
              <div className="flex items-center gap-2">
                <input
                  value={p.name}
                  onChange={(e) => patch(p.id, { name: e.target.value })}
                  placeholder="Name"
                  aria-label="Profile name"
                  className="min-w-0 flex-1 rounded-md border border-edge-2 bg-bg-base px-2.5 py-1.5 font-display text-sm text-fg-base outline-none focus:border-accent/45"
                />
                <button
                  onClick={() => setDefaultProfileId(defaultProfileId === p.id ? null : p.id)}
                  title={
                    defaultProfileId === p.id
                      ? 'New terminals open with this profile'
                      : 'Use this profile for new terminals'
                  }
                  aria-pressed={defaultProfileId === p.id}
                  className={cn(
                    'rounded-md border px-2.5 py-1.5 font-display text-xs transition-colors',
                    defaultProfileId === p.id
                      ? 'border-accent/50 bg-accent-soft text-fg-base'
                      : 'border-edge-2 text-fg-subtle hover:bg-surface-2 hover:text-fg-base',
                  )}
                >
                  Default
                </button>
                <button
                  onClick={() => remove(p.id)}
                  title="Delete profile"
                  aria-label={`Delete ${p.name}`}
                  className="rounded-md p-1.5 text-fg-subtle transition-colors hover:bg-surface-2 hover:text-status-err"
                >
                  <Trash2 size={12} strokeWidth={2.1} />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={p.shell}
                  onChange={(e) => patch(p.id, { shell: e.target.value })}
                  placeholder="Shell path (blank uses the default)"
                  aria-label="Shell path"
                  spellCheck={false}
                  className={fieldCls}
                />
                <input
                  value={(p.args ?? []).join(' ')}
                  onChange={(e) => patch(p.id, { args: splitArgs(e.target.value) })}
                  placeholder="Arguments, e.g. -l"
                  aria-label="Shell arguments"
                  spellCheck={false}
                  className={fieldCls}
                />
              </div>
              <input
                value={p.cwd ?? ''}
                onChange={(e) => patch(p.id, { cwd: e.target.value || undefined })}
                placeholder="Start in (blank follows the file tree)"
                aria-label="Working directory"
                spellCheck={false}
                className={cn(fieldCls, 'w-full')}
              />
            </Panel>
          ))}
        </div>
      )}
    </Group>
  );
}

/**
 * Split a shell-argument string on whitespace, honouring single and double
 * quotes so a path with a space survives as one argument. Not a full shell
 * lexer — no escapes, no variable expansion — because these go straight to
 * the PTY spawn as an argv array, never through a shell that would expand
 * them anyway.
 */
export function splitArgs(input: string): string[] {
  const out: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let has = false;
  for (const ch of input) {
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      has = true; // `""` is a real (empty) argument
      continue;
    }
    if (/\s/.test(ch)) {
      if (has || current) out.push(current);
      current = '';
      has = false;
      continue;
    }
    current += ch;
  }
  if (has || current) out.push(current);
  return out;
}

/**
 * A pane's opening line. Every pane has one, so the answer to "where am I"
 * comes from the content rather than from which rail row happens to be lit.
 */
function PaneHeader({ title, blurb }: { title: string; blurb: string }) {
  return (
    <header className="mb-9">
      <h2 className="font-display text-xl font-semibold tracking-tight text-fg-base">{title}</h2>
      <p className="mt-1.5 max-w-[56ch] font-display text-sm leading-relaxed text-fg-muted">
        {blurb}
      </p>
    </header>
  );
}

/**
 * A titled set of related settings.
 *
 * The explanation sits *above* the controls, not below them — a hint you read
 * after acting is a footnote, and this window had a lot of footnotes.
 * `action` takes an optional right-aligned control for the whole group
 * (a "Reset" button, say) so groups don't need a row just to hold one.
 */
function Group({
  title,
  hint,
  action,
  children,
}: {
  title: string;
  hint?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section data-group={title} className="mb-8 scroll-mt-6 last:mb-0">
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <div className="min-w-0">
          <h3 className="font-display text-sm font-semibold tracking-tight text-fg-base">
            {title}
          </h3>
          {hint && (
            <p className="mt-1 max-w-[62ch] font-display text-xs leading-relaxed text-fg-muted">
              {hint}
            </p>
          )}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      {children}
    </section>
  );
}

/**
 * The single container a group's rows live in. One border for the whole set,
 * hairlines between the rows — instead of the previous box-per-setting, which
 * drew forty competing outlines on a pane that holds six choices.
 */
function Rows({ children }: { children: React.ReactNode }) {
  return (
    <div className="divide-y divide-edge-1 overflow-hidden rounded-squircle border border-edge-1 bg-surface-1">
      {children}
    </div>
  );
}

/** One setting inside a `Rows` container: label, optional hint, one control. */
function Row({
  label,
  hint,
  control,
  disabled = false,
}: {
  label: string;
  hint?: string;
  control: React.ReactNode;
  /** Dims and blocks the row — for a setting that only means something while
   *  another one is on. */
  disabled?: boolean;
}) {
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-6 px-4 py-3',
        disabled && 'pointer-events-none opacity-45',
      )}
    >
      <div className="min-w-0">
        <p className="font-display text-sm tracking-tight text-fg-base">{label}</p>
        {hint && (
          <p className="mt-0.5 max-w-[58ch] font-display text-xs leading-relaxed text-fg-subtle">
            {hint}
          </p>
        )}
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}

/** Free-form content that still wants the group container — a picker grid, an
 *  input pair, an editor. Same border and ground as `Rows`, no divisions. */
function Panel({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('rounded-squircle border border-edge-1 bg-surface-1 p-4', className)}>
      {children}
    </div>
  );
}

function SidebarRow({
  icon: Icon,
  label,
  active,
  onClick,
}: {
  icon: typeof Cpu;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'source-row flex items-center gap-2.5 rounded-md px-2.5 py-[7px] text-left font-display text-sm tracking-tight',
        active
          ? 'bg-accent-soft font-medium text-fg-base'
          : 'text-fg-base/80 hover:bg-surface-2 hover:text-fg-base',
      )}
    >
      <Icon
        size={14}
        strokeWidth={1.9}
        className={active ? 'text-accent-bright' : 'text-fg-muted'}
      />
      {label}
    </button>
  );
}
