import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Archive,
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  FolderTree,
  GitBranch,
  GitCompare,
  GitMerge,
  GitPullRequest,
  History,
  ListOrdered,
  Minus,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
  Bot,
  Boxes,
  Cloud,
  Tag,
  Target,
} from 'lucide-react';
import {
  fsReadFile,
  gitBranchCreate,
  gitBranchDelete,
  gitBranchRename,
  gitCheckoutOurs,
  gitCheckoutTheirs,
  gitCommit,
  gitCommitAmend,
  gitDiff,
  gitDiscard,
  gitFetch,
  gitInit,
  gitLastMessage,
  gitMerge,
  gitPull,
  gitPushRemote,
  gitStage,
  gitStashDrop,
  gitStashList,
  gitStashPop,
  gitStashPush,
  gitRebaseAbort,
  gitRebaseContinue,
  gitReflog,
  gitRemoteAdd,
  gitRemoteRemove,
  gitRemoteSetUrl,
  gitRemotes,
  gitSubmodules,
  gitTagCreate,
  gitTagDelete,
  gitTagPush,
  gitTags,
  gitUnstage,
  gitWindowOpen,
  isTauri,
  type GitBranchInfo,
  type GitChangeEntry,
  type GitDiffScope,
  type GitRemoteInfo,
  type GitStashEntry,
  type GitSubmoduleEntry,
  type GitTagInfo,
} from '../lib/tauri';
import { agentTouched, useAgentRun } from '../state/agentRun';
import { useFiles } from '../state/files';
import { useGit } from '../state/git';
import { useGitUi } from '../state/gitUi';
import { Tooltip } from './Tooltip';
import { useWorkspace } from '../state/workspace';
import { fileIcon } from '../lib/fileIcons';
import { cn } from '../lib/cn';
import { useFocusTrap, useMenuFocus } from '../lib/focus';
import { askConfirm, askText } from '../state/confirm';
import { copyText } from '../lib/clipboard';
import { toast, toastError } from '../state/toast';
import { notifyEvent } from '../lib/notifyEvent';
import { PanelTitle } from './PanelTitle';
import { Button, ErrorNote } from './ui';
import { MenuItem, Popover } from './git/Popover';
import { MOD_ENTER } from '../state/shortcuts';

// ~800 lines of worktree + rebase UI, only pulled in when one is opened.
const WorktreePanel = lazy(() =>
  import('./git/WorktreePanel').then((m) => ({ default: m.WorktreePanel })),
);
const RebasePanel = lazy(() =>
  import('./git/RebasePanel').then((m) => ({ default: m.RebasePanel })),
);
const ReflogPanel = lazy(() =>
  import('./git/ReflogPanel').then((m) => ({ default: m.ReflogPanel })),
);
const BisectPanel = lazy(() =>
  import('./git/BisectPanel').then((m) => ({ default: m.BisectPanel })),
);
const PrPanel = lazy(() =>
  import('./git/PrPanel').then((m) => ({ default: m.PrPanel })),
);
const CommitHistory = lazy(() =>
  import('./git/CommitHistory').then((m) => ({ default: m.CommitHistory })),
);

/** Path separator that matches the workspace root style. */
function joinPath(root: string, rel: string): string {
  const sep = root.includes('\\') ? '\\' : '/';
  const trimmedRoot = root.replace(/[\\/]+$/, '');
  const native = rel.replace(/[\\/]+/g, sep);
  return `${trimmedRoot}${sep}${native}`;
}

function basename(p: string): string {
  const cleaned = p.replace(/[\\/]+$/, '');
  const idx = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'));
  return idx >= 0 ? cleaned.slice(idx + 1) : cleaned;
}

function dirname(p: string): string {
  const cleaned = p.replace(/[\\/]+$/, '');
  const idx = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'));
  return idx > 0 ? cleaned.slice(0, idx) : '';
}

type Section = 'staged' | 'changes' | 'untracked' | 'conflict';

function sectionFor(entry: GitChangeEntry): Section {
  switch (entry.kind) {
    case 'staged':
      return 'staged';
    case 'both':
    case 'unstaged':
      return 'changes';
    case 'untracked':
      return 'untracked';
    case 'conflict':
      return 'conflict';
    // Unreachable: the git store strips ignored entries before they get here.
    // Spelled out anyway so the switch stays exhaustive over the union.
    case 'ignored':
      return 'changes';
  }
}

const SECTION_LABEL: Record<Section, string> = {
  staged: 'Staged changes',
  changes: 'Changes',
  untracked: 'Untracked',
  conflict: 'Merge conflicts',
};

const SECTION_ORDER: Section[] = ['conflict', 'staged', 'changes', 'untracked'];

/**
 * A small (16×16) tinted pill tone for the status letter. Returns Tailwind
 * classes for bg + text + ring so the chip reads as a single semantic unit
 * (think: tape label on a workshop drawer).
 */
function statusChipTone(letter: string): {
  bg: string;
  text: string;
  ring: string;
} {
  switch (letter.toUpperCase()) {
    case 'M':
      return {
        bg: 'bg-status-warn/15',
        text: 'text-status-warn',
        ring: 'ring-status-warn/25',
      };
    case 'A':
      return {
        bg: 'bg-status-ok/15',
        text: 'text-status-ok',
        ring: 'ring-status-ok/25',
      };
    case 'D':
      return {
        bg: 'bg-status-err/15',
        text: 'text-status-err',
        ring: 'ring-status-err/25',
      };
    case 'R':
    case 'C':
      return {
        bg: 'bg-accent-soft',
        text: 'text-accent-bright',
        ring: 'ring-accent/25',
      };
    case 'U':
      return {
        bg: 'bg-status-err/18',
        text: 'text-status-err',
        ring: 'ring-status-err/30',
      };
    case '?':
      return {
        bg: 'bg-surface-1',
        text: 'text-fg-muted',
        ring: 'ring-edge-2',
      };
    default:
      return {
        bg: 'bg-surface-1',
        text: 'text-fg-muted',
        ring: 'ring-edge-2',
      };
  }
}

/**
 * Section "character" — a soft dot + label tone applied to each group header.
 * Kept deliberately quiet so the colors function as wayfinding, not chrome.
 */
function sectionAccent(section: Section): {
  dot: string;
  pulse: boolean;
  label: string;
} {
  switch (section) {
    case 'conflict':
      return { dot: 'bg-status-err', pulse: true, label: 'text-status-err/85' };
    case 'staged':
      return { dot: 'bg-status-ok', pulse: false, label: 'text-fg-base/80' };
    case 'changes':
      return { dot: 'bg-status-warn', pulse: false, label: 'text-fg-base/80' };
    case 'untracked':
      return { dot: 'bg-fg-muted/60', pulse: false, label: 'text-fg-muted' };
  }
}

/** Quick +/- counter used in the diff modal footer. */
function diffStats(text: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of text.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    if (line.startsWith('+')) added += 1;
    else if (line.startsWith('-')) removed += 1;
  }
  return { added, removed };
}

/** Split a repo-relative path into its breadcrumb segments. */
function pathSegments(p: string): string[] {
  return p
    .replace(/[\\/]+$/, '')
    .split(/[\\/]+/)
    .filter(Boolean);
}

export function SourceControl() {
  const root = useFiles((s) => s.root);
  const openFile = useWorkspace((s) => s.openFile);
  const openDiff = useWorkspace((s) => s.openDiff);
  const openMerge = useWorkspace((s) => s.openMerge);

  // Single shared refresh driver lives in `Sidebar`; we just subscribe to the cache.
  const info = useGit((s) => s.info);
  const repoRoot = useGit((s) => s.repoRoot);
  const entries = useGit((s) => s.entries);
  const loading = useGit((s) => s.loading);
  const storeError = useGit((s) => s.error);
  const refreshStore = useGit((s) => s.refresh);

  // Agent review: when a CLI was launched against this root, `baseline` holds
  // what was already dirty then, so the panel can narrow to what the agent did.
  const baseline = useAgentRun((s) => (root ? s.baselines[root] : undefined));
  const filtering = useAgentRun((s) => s.filtering);
  const reviewing = !!baseline && filtering;
  const [restoring, setRestoring] = useState(false);

  const [opError, setOpError] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  // Remote ops
  const [remoteOp, setRemoteOp] = useState<'fetch' | 'pull' | 'push' | null>(null);
  /** Last remote op's outcome: a plain sentence, with git's own output
   *  behind "Details". */
  const [remoteMsg, setRemoteMsg] = useState<{ text: string; detail?: string } | null>(null);

  // Stash
  const [stashes, setStashes] = useState<GitStashEntry[]>([]);
  const [stashOpen, setStashOpen] = useState(false);
  const [stashBusy, setStashBusy] = useState(false);

  // Amend
  const [amendMode, setAmendMode] = useState(false);
  /** Which half of the panel is showing — the working tree, or the branch's
   *  commits. Everything below the header belongs to one tab or the other. */
  const [tab, setTab] = useState<'changes' | 'history'>('changes');

  // Branch management panel
  const [branchPanelOpen, setBranchPanelOpen] = useState(false);
  // Worktrees / rebase expand inline below the launcher bar; the open flags
  // live in `useGitUi` so the ⌘K palette and rail menu can open them too.
  // Expanded panels move out to the App-level modal, so the panel skips them
  // — but the launcher stays lit, since the panel is still open.
  const worktreesOpen = useGitUi((s) => s.worktreePanelOpen);
  const rebaseOpen = useGitUi((s) => s.rebasePanelOpen);
  const reflogOpen = useGitUi((s) => s.reflogPanelOpen);
  const bisectOpen = useGitUi((s) => s.bisectPanelOpen);
  const worktreesInline = useGitUi((s) => s.worktreePanelOpen && !s.worktreeExpanded);
  const rebaseInline = useGitUi((s) => s.rebasePanelOpen && !s.rebaseExpanded);
  const reflogInline = useGitUi((s) => s.reflogPanelOpen && !s.reflogExpanded);
  const bisectInline = useGitUi((s) => s.bisectPanelOpen && !s.bisectExpanded);
  const prInline = useGitUi((s) => s.prPanelView.kind !== 'closed' && !s.prExpanded);

  // Commit switches — `-S` and `-s`, remembered across sessions.
  const signCommits = useGitUi((s) => s.signCommits);
  const signoffCommits = useGitUi((s) => s.signoffCommits);

  // Tags / remotes / submodules — collapsible sections beside Stash.
  const [tags, setTags] = useState<GitTagInfo[]>([]);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [tagBusy, setTagBusy] = useState(false);
  const [newTagName, setNewTagName] = useState('');
  const [remotes, setRemotes] = useState<GitRemoteInfo[]>([]);
  // False until the first `gitRemotes` answer, so "Add a remote first" never
  // flashes on a repo that has one.
  const [remotesKnown, setRemotesKnown] = useState(false);
  const publishRemote =
    remotes.find((r) => r.name === 'origin')?.name ?? remotes[0]?.name ?? 'origin';
  const [remotesOpen, setRemotesOpen] = useState(false);
  const [remoteBusy, setRemoteBusy] = useState(false);
  const [newRemoteName, setNewRemoteName] = useState('');
  const [newRemoteUrl, setNewRemoteUrl] = useState('');
  const [submodules, setSubmodules] = useState<GitSubmoduleEntry[]>([]);
  const [submodulesOpen, setSubmodulesOpen] = useState(false);
  // The rarer tools sit behind one disclosure so the panel opens on what
  // most people need: changes, commit, sync, stash.
  const [moreToolsOpen, setMoreToolsOpen] = useState(false);

  // Set when a push comes back rejected, so the banner can offer the
  // force-with-lease retry rather than hiding it behind a modifier key.
  const [pushRejected, setPushRejected] = useState(false);
  const [rebaseBusy, setRebaseBusy] = useState(false);
  const [branches, setBranches] = useState<GitBranchInfo[]>([]);
  const [branchesLoading, setBranchesLoading] = useState(false);
  const [newBranchName, setNewBranchName] = useState('');
  const [renamingBranch, setRenamingBranch] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [contextMenu, setContextMenu] = useState<{
    entry: GitChangeEntry;
    section: Section;
    x: number;
    y: number;
  } | null>(null);
  const [diffTarget, setDiffTarget] = useState<{
    entry: GitChangeEntry;
    section: Section;
  } | null>(null);
  const [discardTarget, setDiscardTarget] = useState<{
    entry: GitChangeEntry;
    section: Section;
  } | null>(null);

  const error = opError ?? storeError;

  const refresh = useCallback(async () => {
    if (!isTauri || !root) return;
    await refreshStore(root);
  }, [refreshStore, root]);

  /**
   * Put the tree back as it was before the agent started.
   *
   * Confirmed, and named for what it actually does: tracked files are
   * restored, files the agent created are left in place. Promising a clean
   * undo and then leaving new files behind would be the worse outcome, so the
   * dialog says which is which.
   */
  const restoreCheckpoint = useCallback(async () => {
    if (!root || !baseline?.checkpoint) return;
    const ok = await askConfirm({
      title: `Undo ${baseline.agent}'s changes?`,
      body: 'Restores every tracked file to how it was when the agent started. Files it created are left in place for you to delete. Your staged selection is untouched.',
      confirmLabel: 'Undo run',
      destructive: true,
    });
    if (!ok) return;
    setRestoring(true);
    try {
      await useAgentRun.getState().restore(root);
      await refresh();
      toast(`Restored to before ${baseline.agent} started.`);
    } catch (err) {
      toastError(`Undo failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setRestoring(false);
    }
  }, [root, baseline, refresh]);

  /** Remote ops flash their result inline, so only a failure is worth a
 *  notification: it is the outcome you want to find later, having switched
 *  away while the push ran. */
function notifyGitFailure(title: string, err: unknown): void {
  const msg = err instanceof Error ? err.message : String(err);
  notifyEvent({
    source: 'git',
    title,
    // git's first line names the failure; the rest is usually a hint block.
    body: msg.split('\n')[0]?.slice(0, 160),
    tone: 'error',
    target: { kind: 'sidebar', view: 'git' },
  });
}

// ── Remote ops ──────────────────────────────────────────────────────────────

  const handleFetch = useCallback(async () => {
    if (!root || remoteOp) return;
    setRemoteOp('fetch');
    setRemoteMsg(null);
    setOpError(null);
    try {
      const res = await gitFetch(root);
      setRemoteMsg({ text: 'Fetched from the remote.', detail: res.message });
      await refreshStore(root);
    } catch (e) {
      setOpError(String(e));
      notifyGitFailure('Fetch failed', e);
    } finally {
      setRemoteOp(null);
    }
  }, [root, remoteOp, refreshStore]);

  const handlePull = useCallback(async () => {
    if (!root || remoteOp) return;
    setRemoteOp('pull');
    setRemoteMsg(null);
    setOpError(null);
    try {
      const res = await gitPull(root, false);
      setRemoteMsg({ text: 'Pulled the latest commits.', detail: res.message });
      await refreshStore(root);
    } catch (e) {
      setOpError(String(e));
      notifyGitFailure('Pull failed', e);
    } finally {
      setRemoteOp(null);
    }
  }, [root, remoteOp, refreshStore]);

  const handlePush = useCallback(
    async (force = false) => {
      if (!root || remoteOp) return;
      setRemoteOp('push');
      setRemoteMsg(null);
      setOpError(null);
      setPushRejected(false);
      try {
        // A bare `git push --set-upstream` fails on a new branch ("has no
        // upstream branch"), so the first push names the remote and branch.
        const publish = !info?.upstream && !!info?.branch;
        const res = publish
          ? await gitPushRemote(root, publishRemote, info?.branch, force, true)
          : await gitPushRemote(root, undefined, undefined, force, false);
        setRemoteMsg({
          text: publish ? `Published ${info?.branch} to ${publishRemote}.` : 'Pushed your commits.',
          detail: res.message,
        });
        await refreshStore(root);
      } catch (e) {
        const msg = String(e);
        setOpError(msg);
        // A rebase or amend leaves the remote ahead of a history that no
        // longer contains it; that's the one case force-with-lease is for.
        const rejected = /rejected|non-fast-forward|fetch first/i.test(msg);
        setPushRejected(rejected);
        notifyGitFailure(rejected ? 'Push rejected' : 'Push failed', e);
      } finally {
        setRemoteOp(null);
      }
    },
    [root, remoteOp, info?.upstream, info?.branch, publishRemote, refreshStore],
  );

  const handleForcePush = useCallback(async () => {
    if (!root) return;
    const ok = await askConfirm({
      title: 'Overwrite the remote branch?',
      body: "Commits on the remote that you don't have will be lost for everyone.",
      confirmLabel: 'Overwrite remote',
      destructive: true,
    });
    if (ok) await handlePush(true);
  }, [root, handlePush]);

  /** Pull, then push only if the pull went through. Backs the header's Sync
   *  and the rejected-push banner. With no upstream there is nothing to pull
   *  yet, so it goes straight to the first push, which publishes the branch
   *  and sets its upstream. */
  const handleSync = useCallback(async () => {
    if (!root || remoteOp) return;
    if (info?.upstream) {
      setRemoteOp('pull');
      setRemoteMsg(null);
      setOpError(null);
      setPushRejected(false);
      try {
        await gitPull(root, false);
        await refreshStore(root);
      } catch (e) {
        setOpError(String(e));
        notifyGitFailure('Pull failed', e);
        return;
      } finally {
        setRemoteOp(null);
      }
    }
    await handlePush();
  }, [root, remoteOp, info?.upstream, refreshStore, handlePush]);

  // ── Stash ────────────────────────────────────────────────────────────────────

  const loadStashes = useCallback(async () => {
    if (!root) return;
    try {
      const list = await gitStashList(root);
      setStashes(list);
    } catch {
      setStashes([]);
    }
  }, [root]);

  useEffect(() => {
    if (stashOpen) void loadStashes();
  }, [stashOpen, loadStashes]);

  const handleStashPush = useCallback(async () => {
    if (!root || stashBusy) return;
    setStashBusy(true);
    setOpError(null);
    try {
      await gitStashPush(root);
      await refreshStore(root);
      await loadStashes();
      toast('Changes stashed');
    } catch (e) {
      setOpError(String(e));
    } finally {
      setStashBusy(false);
    }
  }, [root, stashBusy, refreshStore, loadStashes]);

  const handleStashPop = useCallback(async (index?: number) => {
    if (!root || stashBusy) return;
    setStashBusy(true);
    setOpError(null);
    try {
      await gitStashPop(root, index);
      await refreshStore(root);
      await loadStashes();
      toast('Stash applied');
    } catch (e) {
      setOpError(String(e));
    } finally {
      setStashBusy(false);
    }
  }, [root, stashBusy, refreshStore, loadStashes]);

  const handleStashDrop = useCallback(async (index: number) => {
    if (!root || stashBusy) return;
    const ok = await askConfirm({
      title: 'Delete this stash?',
      body: "Its changes can't be recovered.",
      confirmLabel: 'Delete stash',
      destructive: true,
    });
    if (!ok) return;
    setStashBusy(true);
    setOpError(null);
    try {
      await gitStashDrop(root, index);
      await loadStashes();
      toast('Stash dropped');
    } catch (e) {
      setOpError(String(e));
    } finally {
      setStashBusy(false);
    }
  }, [root, stashBusy, loadStashes]);

  // ── Amend ────────────────────────────────────────────────────────────────────

  const handleToggleAmend = useCallback(async () => {
    if (!root) return;
    const next = !amendMode;
    setAmendMode(next);
    if (next && !message) {
      try {
        const lastMsg = await gitLastMessage(root);
        if (lastMsg) setMessage(lastMsg);
      } catch {
        // ignore
      }
    }
  }, [amendMode, message, root]);

  const handleAmendCommit = useCallback(async () => {
    if (!root || busy) return;
    const msg = message.trim();
    if (!msg) { setOpError('write a commit message'); return; }
    setBusy(true);
    setOpError(null);
    try {
      const res = await gitCommitAmend(root, msg, {
        sign: signCommits,
        signoff: signoffCommits,
      });
      setMessage('');
      setAmendMode(false);
      toast(res.short ? `Amended as ${res.short}` : 'Commit amended');
      await refresh();
    } catch (e) {
      setOpError(String(e));
    } finally {
      setBusy(false);
    }
  }, [busy, message, refresh, root, signCommits, signoffCommits]);

  // ── Rebase in progress ───────────────────────────────────────────────────────

  const handleRebaseStep = useCallback(
    async (step: 'continue' | 'abort') => {
      if (!root || rebaseBusy) return;
      if (
        step === 'abort' &&
        !(await askConfirm({
          title: 'Stop the rebase?',
          body: 'Your branch goes back to how it was before it started.',
          confirmLabel: 'Stop rebase',
        }))
      )
        return;
      setRebaseBusy(true);
      setOpError(null);
      try {
        if (step === 'continue') {
          await gitRebaseContinue(root);
          toast('Rebase continued');
        } else {
          await gitRebaseAbort(root);
          toast('Rebase stopped');
        }
        await refreshStore(root);
      } catch (e) {
        setOpError(String(e));
      } finally {
        setRebaseBusy(false);
      }
    },
    [root, rebaseBusy, refreshStore],
  );

  // ── Tags ─────────────────────────────────────────────────────────────────────

  const loadTags = useCallback(async () => {
    if (!root) return;
    try {
      setTags(await gitTags(root));
    } catch {
      setTags([]);
    }
  }, [root]);

  useEffect(() => {
    if (tagsOpen) void loadTags();
  }, [tagsOpen, loadTags]);

  const handleTagCreate = useCallback(async () => {
    const name = newTagName.trim();
    if (!root || !name || tagBusy) return;
    setTagBusy(true);
    setOpError(null);
    try {
      await gitTagCreate(root, name);
      setNewTagName('');
      await loadTags();
      toast(`Tagged HEAD as ${name}`);
    } catch (e) {
      setOpError(String(e));
    } finally {
      setTagBusy(false);
    }
  }, [root, newTagName, tagBusy, loadTags]);

  const handleTagDelete = useCallback(
    async (name: string) => {
      if (!root || tagBusy) return;
      const ok = await askConfirm({
        title: `Delete tag ${name}?`,
        body: 'Only the local tag — a copy already pushed to a remote stays there.',
        confirmLabel: 'Delete',
        destructive: true,
      });
      if (!ok) return;
      setTagBusy(true);
      try {
        await gitTagDelete(root, name);
        await loadTags();
        toast(`Deleted ${name}`);
      } catch (e) {
        setOpError(String(e));
      } finally {
        setTagBusy(false);
      }
    },
    [root, tagBusy, loadTags],
  );

  const handleTagPush = useCallback(
    async (name: string) => {
      if (!root || tagBusy) return;
      setTagBusy(true);
      setOpError(null);
      try {
        const res = await gitTagPush(root, name);
        setRemoteMsg({ text: `Pushed tag ${name}.`, detail: res.message });
      } catch (e) {
        setOpError(String(e));
      } finally {
        setTagBusy(false);
      }
    },
    [root, tagBusy],
  );

  // ── Remotes ──────────────────────────────────────────────────────────────────

  const loadRemotes = useCallback(async () => {
    if (!root) return;
    try {
      setRemotes(await gitRemotes(root));
    } catch {
      setRemotes([]);
    }
    setRemotesKnown(true);
  }, [root]);

  // Also needed without the Remotes tool open: an untracked branch's sync
  // button has to know where it would publish to.
  const noUpstream = !!info?.branch && !info.upstream;
  useEffect(() => {
    if (remotesOpen || noUpstream) void loadRemotes();
  }, [remotesOpen, noUpstream, loadRemotes]);

  const handleRemoteAdd = useCallback(async () => {
    const name = newRemoteName.trim();
    const url = newRemoteUrl.trim();
    if (!root || !name || !url || remoteBusy) return;
    setRemoteBusy(true);
    setOpError(null);
    try {
      await gitRemoteAdd(root, name, url);
      setNewRemoteName('');
      setNewRemoteUrl('');
      await loadRemotes();
      toast(`Added remote ${name}`);
    } catch (e) {
      setOpError(String(e));
    } finally {
      setRemoteBusy(false);
    }
  }, [root, newRemoteName, newRemoteUrl, remoteBusy, loadRemotes]);

  const handleRemoteSetUrl = useCallback(
    async (name: string, current: string) => {
      if (!root || remoteBusy) return;
      const url = await askText(
        `URL for ${name}`,
        { label: 'Fetch and push URL', value: current, placeholder: 'git@host:owner/repo.git' },
        'Save',
      );
      if (url === null || !url.trim() || url.trim() === current) return;
      setRemoteBusy(true);
      setOpError(null);
      try {
        await gitRemoteSetUrl(root, name, url.trim());
        await loadRemotes();
        toast(`Updated ${name}`);
      } catch (e) {
        setOpError(String(e));
      } finally {
        setRemoteBusy(false);
      }
    },
    [root, remoteBusy, loadRemotes],
  );

  const handleRemoteRemove = useCallback(
    async (name: string) => {
      if (!root || remoteBusy) return;
      const ok = await askConfirm({
        title: `Remove remote ${name}?`,
        body: 'Local branches tracking it lose their upstream.',
        confirmLabel: 'Remove',
        destructive: true,
      });
      if (!ok) return;
      setRemoteBusy(true);
      try {
        await gitRemoteRemove(root, name);
        await loadRemotes();
      } catch (e) {
        setOpError(String(e));
      } finally {
        setRemoteBusy(false);
      }
    },
    [root, remoteBusy, loadRemotes],
  );

  // ── Submodules ───────────────────────────────────────────────────────────────

  // Probed once per root rather than on expand: the section hides itself
  // entirely when the repo has none, which is the common case.
  useEffect(() => {
    if (!isTauri || !root) {
      setSubmodules([]);
      return;
    }
    let cancelled = false;
    void gitSubmodules(root)
      .then((list) => {
        if (!cancelled) setSubmodules(list);
      })
      .catch(() => {
        if (!cancelled) setSubmodules([]);
      });
    return () => {
      cancelled = true;
    };
  }, [root]);

  // ── Branch management ────────────────────────────────────────────────────────

  const loadBranches = useCallback(async () => {
    if (!root) return;
    setBranchesLoading(true);
    try {
      const { gitBranches } = await import('../lib/tauri');
      const list = await gitBranches(root);
      setBranches(list);
    } catch {
      setBranches([]);
    } finally {
      setBranchesLoading(false);
    }
  }, [root]);

  useEffect(() => {
    if (branchPanelOpen) void loadBranches();
  }, [branchPanelOpen, loadBranches]);

  const handleBranchCreate = useCallback(async (checkout: boolean) => {
    if (!root || !newBranchName.trim()) return;
    setBusy(true);
    setOpError(null);
    try {
      await gitBranchCreate(root, newBranchName.trim(), checkout);
      setNewBranchName('');
      await loadBranches();
      if (checkout) await refreshStore(root);
      toast(`Branch "${newBranchName.trim()}" created`);
    } catch (e) {
      setOpError(String(e));
    } finally {
      setBusy(false);
    }
  }, [root, newBranchName, loadBranches, refreshStore]);

  const handleBranchDelete = useCallback(async (name: string, force = false) => {
    if (!root) return;
    setBusy(true);
    setOpError(null);
    try {
      await gitBranchDelete(root, name, force);
      await loadBranches();
      toast(`Branch "${name}" deleted`);
    } catch (e) {
      if (!force && String(e).includes('not fully merged')) {
        const forced = await askConfirm({
          title: `"${name}" is not fully merged.`,
          body: 'Deleting it now drops the commits that are only on this branch.',
          confirmLabel: 'Delete anyway',
          destructive: true,
        });
        if (forced) await handleBranchDelete(name, true);
      } else {
        setOpError(String(e));
      }
    } finally {
      setBusy(false);
    }
  }, [root, loadBranches]);

  const handleBranchRename = useCallback(async (oldName: string) => {
    if (!root || !renameValue.trim()) return;
    setBusy(true);
    setOpError(null);
    try {
      await gitBranchRename(root, oldName, renameValue.trim());
      setRenamingBranch(null);
      setRenameValue('');
      await loadBranches();
      await refreshStore(root);
      toast('Branch renamed');
    } catch (e) {
      setOpError(String(e));
    } finally {
      setBusy(false);
    }
  }, [root, renameValue, loadBranches, refreshStore]);

  const handleMerge = useCallback(async (branchName: string) => {
    if (!root) return;
    setBusy(true);
    setOpError(null);
    try {
      const res = await gitMerge(root, branchName);
      if (res.conflicts) {
        setOpError(`Merge conflicts — resolve and commit.\n${res.message}`);
      } else {
        toast(`Merged "${branchName}"`);
      }
      await refreshStore(root);
    } catch (e) {
      setOpError(String(e));
    } finally {
      setBusy(false);
    }
  }, [root, refreshStore]);

  /** `git init` the open folder, then let the store pick the new repo up. */
  const handleInit = useCallback(async () => {
    if (!root || busy) return;
    setBusy(true);
    setOpError(null);
    try {
      await gitInit(root);
      await useGit.getState().refresh(root);
      toast('Now tracking changes in this folder');
    } catch (e) {
      setOpError(String(e));
    } finally {
      setBusy(false);
    }
  }, [root, busy]);

  // Everything below — sections, counts, stage-all, the commit box — runs off
  // `visible`, so the review filter narrows the whole panel rather than just
  // hiding rows. "Stage all" while reviewing stages the agent's work only,
  // which is the point.
  const visible = useMemo(
    () => (reviewing ? entries.filter((e) => agentTouched(baseline.before, e)) : entries),
    [entries, reviewing, baseline],
  );

  /** Agent-touched count, independent of whether the filter is on — the
   *  review bar shows it either way. */
  const agentCount = useMemo(
    () => (baseline ? entries.filter((e) => agentTouched(baseline.before, e)).length : 0),
    [entries, baseline],
  );

  const grouped = useMemo(() => {
    const buckets: Record<Section, GitChangeEntry[]> = {
      staged: [],
      changes: [],
      untracked: [],
      conflict: [],
    };
    for (const e of visible) {
      buckets[sectionFor(e)].push(e);
    }
    for (const k of Object.keys(buckets) as Section[]) {
      buckets[k].sort((a, b) => a.path.localeCompare(b.path));
    }
    return buckets;
  }, [visible]);

  const stagedCount = grouped.staged.length;
  const total = visible.length;

  const handleOpen = useCallback(
    (entry: GitChangeEntry) => {
      if (!root) return;
      const abs = joinPath(root, entry.path);
      // A conflicted file opens in the merge view. `--ours` / `--theirs`
      // stay on the row for the cases where one side is simply right.
      if (entry.kind === 'conflict') {
        openMerge(abs, root);
        return;
      }
      if (entry.kind === 'untracked') {
        openFile(abs);
        return;
      }
      const scope = entry.kind === 'staged' ? 'staged' : 'worktree';
      openDiff(abs, root, scope);
    },
    [openDiff, openFile, openMerge, root],
  );

  const runWithRefresh = useCallback(
    async (op: () => Promise<void>) => {
      if (!root || busy) return;
      setBusy(true);
      setOpError(null);
      try {
        await op();
        await refresh();
      } catch (e) {
        setOpError(String(e));
      } finally {
        setBusy(false);
      }
    },
    [busy, refresh, root],
  );

  // ── Conflict resolution ───────────────────────────────────────────────────────

  const handleCheckoutOurs = useCallback((path: string) => {
    if (!root) return;
    void runWithRefresh(() => gitCheckoutOurs(root, [path]));
  }, [root, runWithRefresh]);

  const handleCheckoutTheirs = useCallback((path: string) => {
    if (!root) return;
    void runWithRefresh(() => gitCheckoutTheirs(root, [path]));
  }, [root, runWithRefresh]);

  const handleStage = useCallback(
    (paths: string[]) => {
      if (!root || paths.length === 0) return;
      void runWithRefresh(() => gitStage(root, paths));
    },
    [root, runWithRefresh],
  );

  const handleUnstage = useCallback(
    (paths: string[]) => {
      if (!root || paths.length === 0) return;
      void runWithRefresh(() => gitUnstage(root, paths));
    },
    [root, runWithRefresh],
  );

  const handleStageAll = useCallback(() => {
    const paths = [...grouped.changes, ...grouped.untracked].map((e) => e.path);
    handleStage(paths);
  }, [grouped.changes, grouped.untracked, handleStage]);

  const handleUnstageAll = useCallback(() => {
    handleUnstage(grouped.staged.map((e) => e.path));
  }, [grouped.staged, handleUnstage]);

  const handleCommit = useCallback(async () => {
    if (!root || busy) return;
    const msg = message.trim();
    if (!msg) {
      setOpError('write a commit message');
      return;
    }
    if (stagedCount === 0) {
      setOpError('nothing staged');
      return;
    }
    setBusy(true);
    setOpError(null);
    try {
      const res = await gitCommit(root, msg, {
        sign: signCommits,
        signoff: signoffCommits,
      });
      setMessage('');
      toast(res.short ? `Committed ${res.short}` : 'Committed');
      await refresh();
    } catch (e) {
      setOpError(String(e));
    } finally {
      setBusy(false);
    }
  }, [busy, message, refresh, root, stagedCount, signCommits, signoffCommits]);

  const handleDiscard = useCallback(
    async (entry: GitChangeEntry, section: Section) => {
      if (!root) return;
      const tracked: string[] = [];
      const untracked: string[] = [];
      if (section === 'untracked') untracked.push(entry.path);
      else tracked.push(entry.path);
      await runWithRefresh(() => gitDiscard(root, tracked, untracked));
    },
    [root, runWithRefresh],
  );

  const copyToClipboard = useCallback((text: string, label: string) => {
    copyText(text, label);
  }, []);

  const absolutePath = useCallback(
    (rel: string) => (root ? joinPath(root, rel) : rel),
    [root],
  );

  const openContextMenu = useCallback(
    (entry: GitChangeEntry, section: Section, x: number, y: number) => {
      setContextMenu({ entry, section, x, y });
    },
    [],
  );

  const closeContextMenu = useCallback(() => setContextMenu(null), []);

  const onMessageKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        void handleCommit();
      }
    },
    [handleCommit],
  );

  const canCommit =
    isTauri && !!root && !busy && stagedCount > 0 && message.trim().length > 0;

  // Ahead only: push. Behind only: pull. Both or neither: pull then push.
  const ahead = info?.ahead ?? 0;
  const behind = info?.behind ?? 0;
  // No upstream yet: the first push publishes the branch (or, with nowhere to
  // push, the button opens the Remotes tool instead).
  const sync = noUpstream
    ? remotesKnown && remotes.length === 0
      ? {
          label: 'Add a remote first',
          title: 'This repository has no remote to publish to. Add one under Remotes.',
          icon: Cloud,
          run: () => {
            setTab('changes');
            setMoreToolsOpen(true);
            setRemotesOpen(true);
          },
        }
      : {
          label: 'Publish branch',
          title: `Push this branch and track it on ${publishRemote}`,
          icon: Upload,
          run: () => handlePush(),
        }
    : ahead > 0 && behind === 0
      ? { label: `Push ${ahead}`, title: `Push ${ahead} commit${ahead === 1 ? '' : 's'}`, icon: ArrowUpFromLine, run: () => handlePush() }
      : behind > 0 && ahead === 0
        ? { label: `Pull ${behind}`, title: `Pull ${behind} commit${behind === 1 ? '' : 's'}`, icon: ArrowDownToLine, run: handlePull }
        : { label: 'Sync', title: 'Pull, then push', icon: RefreshCw, run: handleSync };
  const anyToolOpen = prInline || worktreesInline || rebaseInline || reflogInline || bisectInline;
  const showMoreTools = moreToolsOpen || anyToolOpen;

  return (
    <div className="flex h-full min-w-0 flex-col">
      {/* Panel label — every other sidebar panel names itself this way
          (Problems, Tests, Containers); this one used to rely on the branch
          name alone to say where you are. */}
      <div className="flex shrink-0 items-center px-3 py-2">
        <PanelTitle view="git" />
      </div>
      {/* Header — branch glyph, name + sync indicators, change count, refresh */}
      <div className="relative flex h-11 shrink-0 items-center gap-1.5 border-b border-border-hairline px-2.5">
        <button
          onClick={() => { if (isTauri && root) setBranchPanelOpen((o) => !o); }}
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-accent-soft ring-1 ring-inset ring-accent/15 transition hover:ring-accent/40"
          title="Branch management"
          aria-label="Branch management"
          aria-expanded={branchPanelOpen}
        >
          <GitBranch size={10.5} strokeWidth={2.2} className="text-accent-bright/90" />
        </button>
        <button
          onClick={() => { if (isTauri && root) setBranchPanelOpen((o) => !o); }}
          className="min-w-0 flex-1 truncate text-left font-display text-sm font-medium tracking-tight text-fg-base/95 hover:text-fg-base"
          aria-expanded={branchPanelOpen}
          title={
            info?.branch
              ? `${info.branch}${info.upstream ? ` → ${info.upstream}` : ''} — click to manage branches`
              : 'not a git repository'
          }
        >
          {info?.branch ?? (info?.head_short ? `detached @ ${info.head_short}` : '—')}
        </button>
        {/* Ahead/behind: the sync button names a one-sided count itself, so
            this only shows when both sides moved. */}
        {info && info.ahead > 0 && info.behind > 0 && (
          <div className="flex items-center gap-1 rounded-md bg-surface-1 px-1.5 py-[2px] font-display text-2xs tabular-nums text-fg-muted">
            <span className="flex items-center gap-[1px]" title={`${info.behind} to pull`}>
              <ArrowDownToLine size={9} strokeWidth={2.4} />
              {info.behind}
            </span>
            <span className="flex items-center gap-[1px]" title={`${info.ahead} to push`}>
              <ArrowUpFromLine size={9} strokeWidth={2.4} />
              {info.ahead}
            </span>
          </div>
        )}
        {total > 0 && (
          <span
            className="flex h-[17px] min-w-[18px] items-center justify-center rounded-full bg-surface-1 px-[5px] font-display text-2xs font-semibold tabular-nums text-fg-base"
            title={`${total} change${total === 1 ? '' : 's'}`}
          >
            {total > 99 ? '99+' : total}
          </span>
        )}
        {/* One sync button named for what it will do, with the individual
            steps one click away. */}
        {isTauri && root && (
          <div className="flex shrink-0 items-center gap-px">
            <Button
              size="sm"
              icon={sync.icon}
              onClick={() => void sync.run()}
              disabled={!!remoteOp || busy}
              title={sync.title}
              className="h-6 rounded-r-none px-2"
            >
              {remoteOp === 'fetch'
                ? 'Fetching…'
                : remoteOp === 'pull'
                  ? 'Pulling…'
                  : remoteOp === 'push'
                    ? 'Pushing…'
                    : sync.label}
            </Button>
            <Popover
              label="More sync options"
              trigger={<ChevronDown size={11} strokeWidth={2.2} />}
              triggerClassName="flex h-6 w-5 items-center justify-center rounded-r-md bg-bg-panel text-fg-muted transition-colors hover:bg-bg-hover hover:text-fg-base"
              width={220}
            >
              {(close) => (
                <>
                  <MenuItem
                    disabled={!!remoteOp}
                    hint="Check for new commits without changing files"
                    onClick={() => { close(); void handleFetch(); }}
                  >
                    Fetch
                  </MenuItem>
                  <MenuItem disabled={!!remoteOp} onClick={() => { close(); void handlePull(); }}>
                    Pull
                  </MenuItem>
                  <MenuItem disabled={!!remoteOp} onClick={() => { close(); void handlePush(); }}>
                    Push
                  </MenuItem>
                  <MenuItem disabled={loading} onClick={() => { close(); void refresh(); }}>
                    Refresh
                  </MenuItem>
                </>
              )}
            </Popover>
          </div>
        )}
        {isTauri && root && (
          <button
            onClick={() => void gitWindowOpen()}
            title="Git history"
            aria-label="Open Git history"
            className={cn(
              'flex h-6 w-6 items-center justify-center rounded-md text-fg-muted transition-all duration-150 ease-apple',
              'hover:bg-surface-2 hover:text-fg-base',
              'active:scale-[0.92]',
            )}
          >
            <History size={11} strokeWidth={2.1} />
          </button>
        )}
      </div>

      {/* Changes / History — the working tree you're about to commit, or the
          commits already on this branch. The count rides on the tab so a
          switch to History doesn't hide how much is uncommitted. */}
      {isTauri && root && (
        <div className="flex shrink-0 items-center gap-0.5 border-b border-border-hairline px-1.5 py-1">
          <PanelTab active={tab === 'changes'} onClick={() => setTab('changes')} count={total}>
            Changes
          </PanelTab>
          <PanelTab active={tab === 'history'} onClick={() => setTab('history')}>
            History
          </PanelTab>
        </div>
      )}

      {/* Mid-operation bar — a stopped rebase (conflict, or an `edit` row)
          needs continue / abort, and the other multi-step operations at
          least need saying out loud. */}
      {isTauri && info?.in_progress && (
        <div className="flex shrink-0 items-center gap-2 border-b border-border-hairline bg-status-warn/[0.08] px-2.5 py-1.5">
          <AlertCircle size={11} strokeWidth={2.2} className="shrink-0 text-status-warn" />
          <span className="min-w-0 flex-1 font-display text-2xs text-fg-muted">
            <span className="font-medium capitalize text-status-warn">
              {info.in_progress}
            </span>{' '}
            in progress
            {grouped.conflict.length > 0 && ` · ${grouped.conflict.length} conflicted`}
          </span>
          {info.in_progress === 'rebase' && (
            <>
              <button
                onClick={() => void handleRebaseStep('continue')}
                disabled={rebaseBusy}
                title="git rebase --continue"
                className="shrink-0 rounded-md bg-accent/15 px-2 py-0.5 font-display text-2xs text-accent ring-1 ring-inset ring-accent/30 hover:bg-accent/25 disabled:opacity-40"
              >
                Continue
              </button>
              <button
                onClick={() => void handleRebaseStep('abort')}
                disabled={rebaseBusy}
                title="git rebase --abort"
                className="shrink-0 rounded-md px-2 py-0.5 font-display text-2xs text-fg-muted hover:bg-surface-2 hover:text-status-err disabled:opacity-40"
              >
                Stop rebase
              </button>
            </>
          )}
        </div>
      )}

      {/* Agent review bar — only while a baseline exists for this root. Names
          the agent and stays visible with the filter off, so a stale baseline
          is never quietly narrowing the panel. */}
      {baseline && (
        <div className="flex shrink-0 items-center gap-2 border-b border-border-hairline bg-surface-1 px-2.5 py-1.5">
          <Bot size={11.5} strokeWidth={2} className="shrink-0 text-fg-subtle" />
          <span className="min-w-0 flex-1 truncate font-display text-2xs text-fg-muted">
            <span className="text-fg-base">{baseline.agent}</span>
            {' · '}
            {agentCount === 0 ? 'no changes yet' : `${agentCount} file${agentCount === 1 ? '' : 's'}`}
          </span>
          <button
            onClick={() => useAgentRun.getState().setFiltering(!filtering)}
            className={cn(
              'shrink-0 rounded-md px-1.5 py-0.5 font-display text-2xs transition-colors',
              filtering
                ? 'bg-surface-3 text-fg-base'
                : 'text-fg-muted hover:bg-surface-2 hover:text-fg-base',
            )}
            title={
              filtering
                ? 'Showing only what the agent changed — click to show every change'
                : 'Showing every change — click to show only what the agent changed'
            }
            aria-pressed={filtering}
          >
            Agent only
          </button>
          {/* Roll the run back. Only offered when a checkpoint was actually
              taken — a clean tree at launch has nothing to restore to. */}
          {baseline.checkpoint && agentCount > 0 && (
            <button
              onClick={() => void restoreCheckpoint()}
              disabled={restoring}
              className="shrink-0 rounded-md px-1.5 py-0.5 font-display text-2xs text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg-base disabled:opacity-50"
              title={`Put tracked files back as they were before ${baseline.agent} started. Files it created are left in place.`}
            >
              {restoring ? 'Restoring…' : 'Undo run'}
            </button>
          )}
          <button
            onClick={() => root && useAgentRun.getState().clear(root)}
            className="shrink-0 text-fg-muted transition-colors hover:text-fg-base"
            aria-label="End agent review"
            title="End agent review"
          >
            <X size={11} />
          </button>
        </div>
      )}

      {/* Always mounted so screen readers hear fetch / pull / push progress
          and results; errors announce themselves through ErrorNote's alert. */}
      <span role="status" aria-live="polite" className="sr-only">
        {remoteOp === 'fetch'
          ? 'Fetching…'
          : remoteOp === 'pull'
            ? 'Pulling…'
            : remoteOp === 'push'
              ? 'Pushing…'
              : (remoteMsg?.text ?? '')}
      </span>

      {/* Remote op result banner */}
      {remoteMsg && (
        <div className="flex shrink-0 items-start gap-2 bg-surface-1 px-3 py-1.5 font-display text-2xs text-fg-muted">
          <div className="min-w-0 flex-1">
            <span className="text-fg-base">{remoteMsg.text}</span>
            {remoteMsg.detail && (
              <details className="mt-0.5">
                <summary className="cursor-pointer text-fg-muted hover:text-fg-base">Details</summary>
                <pre className="selectable mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-words font-mono text-2xs text-fg-muted">
                  {remoteMsg.detail}
                </pre>
              </details>
            )}
          </div>
          <button onClick={() => setRemoteMsg(null)} aria-label="Dismiss" className="shrink-0 text-fg-muted hover:text-fg-base"><X size={11} /></button>
        </div>
      )}

      {/* The remote refused the push. Usually a teammate pushed first, so
          pulling is the way through; overwriting (force-with-lease) is for
          after a rebase or amend, and asks first. */}
      {pushRejected && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 bg-status-warn/10 px-2.5 py-1.5">
          <Upload size={11} strokeWidth={2.2} className="shrink-0 text-status-warn" />
          <span className="min-w-0 flex-1 font-display text-2xs text-fg-base">
            The remote has commits you don't have yet.
          </span>
          <Button
            size="sm"
            variant="primary"
            onClick={() => void handleSync()}
            disabled={!!remoteOp}
            className="h-6 px-2 text-2xs"
          >
            Pull, then push
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void handleForcePush()}
            disabled={!!remoteOp}
            title="git push --force-with-lease"
            className="h-6 px-2 text-2xs"
          >
            Overwrite remote…
          </Button>
          <button
            onClick={() => setPushRejected(false)}
            className="shrink-0 text-fg-muted hover:text-fg-base"
            aria-label="Dismiss"
          >
            <X size={11} />
          </button>
        </div>
      )}

      {/* Branch management panel */}
      {branchPanelOpen && (
        <div className="shrink-0 border-b border-border-hairline bg-surface-1 px-2.5 py-2">
          {/* Create branch */}
          <div className="mb-2 flex gap-1.5">
            <input
              value={newBranchName}
              onChange={(e) => setNewBranchName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void handleBranchCreate(true); }}
              placeholder="new-branch-name"
              aria-label="New branch name"
              className="flex-1 rounded-md bg-surface-1 px-2 py-1 font-mono text-xs text-fg-base placeholder:text-fg-muted outline-none focus:ring-1 focus:ring-accent/40"
            />
            <button
              onClick={() => void handleBranchCreate(true)}
              disabled={!newBranchName.trim() || busy}
              title="Create & switch"
              className="flex h-6 items-center gap-1 rounded-md bg-accent/10 px-2 font-display text-2xs text-accent hover:bg-accent/20 disabled:opacity-40"
            >
              <Plus size={10} strokeWidth={2.5} /> Create
            </button>
          </div>
          {/* Branch list */}
          {branchesLoading ? (
            <p className="px-1 font-display text-2xs text-fg-muted">Loading…</p>
          ) : (
            <ul className="max-h-40 overflow-y-auto space-y-px">
              {branches.filter((b) => !b.remote).map((b) => (
                <li key={b.name} className="group flex items-center gap-1.5 rounded px-1 py-[3px] hover:bg-surface-1">
                  <span className={cn('flex-1 truncate font-mono text-xs', b.current ? 'text-accent' : 'text-fg-base')}>
                    {b.current && <span className="mr-1 text-accent">*</span>}{b.name}
                  </span>
                  {renamingBranch === b.name ? (
                    <>
                      <input
                        autoFocus
                        value={renameValue}
                        aria-label={`New name for ${b.name}`}
                        onChange={(e) => setRenameValue(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') void handleBranchRename(b.name); if (e.key === 'Escape') { setRenamingBranch(null); setRenameValue(''); } }}
                        className="w-28 rounded bg-surface-2 px-1.5 py-0.5 font-mono text-xs outline-none focus:ring-1 focus:ring-accent/40"
                      />
                      <button onClick={() => void handleBranchRename(b.name)} aria-label={`Save new name for ${b.name}`} className="text-accent hover:text-accent-bright"><Check size={10} strokeWidth={2.5} /></button>
                      <button onClick={() => { setRenamingBranch(null); setRenameValue(''); }} aria-label="Cancel rename" className="text-fg-muted hover:text-fg-base"><X size={10} /></button>
                    </>
                  ) : (
                    <span className="flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                      {!b.current && (
                        <button onClick={() => void handleMerge(b.name)} title="Merge into current" aria-label={`Merge ${b.name} into current branch`} className="text-fg-muted hover:text-accent"><GitMerge size={11} strokeWidth={2} /></button>
                      )}
                      <button onClick={() => { setRenamingBranch(b.name); setRenameValue(b.name); }} title="Rename" aria-label={`Rename ${b.name}`} className="text-fg-muted hover:text-fg-base"><Pencil size={10} strokeWidth={2} /></button>
                      {!b.current && (
                        <button onClick={() => void handleBranchDelete(b.name)} title="Delete" aria-label={`Delete branch ${b.name}`} className="text-fg-muted hover:text-status-err"><Trash2 size={10} strokeWidth={2} /></button>
                      )}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Commit composer — card with focus bloom + gradient commit bar */}
      {isTauri && root && tab === 'changes' && (
        <div className="shrink-0 px-2.5 py-2.5">
          <div
            className={cn(
              'group/composer relative rounded-lg border border-edge-1 bg-bg-base',
              'transition-all duration-200 ease-apple',
              'focus-within:border-accent/45 focus-within:shadow-focus',
            )}
          >
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={onMessageKeyDown}
              aria-label="Commit message"
              placeholder={
                stagedCount > 0
                  ? `Commit message…  (${stagedCount} file${stagedCount === 1 ? '' : 's'} staged)`
                  : 'Commit message…  stage a file to begin'
              }
              rows={2}
              disabled={busy}
              className={cn(
                'block w-full resize-none rounded-lg bg-transparent px-2.5 py-2',
                'font-display text-sm leading-snug tracking-tight text-fg-base placeholder:text-fg-muted',
                'outline-none disabled:opacity-60',
              )}
            />
            {/* Right-anchored kbd hint, dims to invisible when textarea is empty */}
            <div
              aria-hidden
              className={cn(
                'pointer-events-none absolute bottom-1.5 right-2 flex items-center gap-1',
                'font-display text-2xs tabular-nums tracking-tight text-fg-muted',
                'transition-opacity duration-200',
                message.length > 0 ? 'opacity-100' : 'opacity-0',
              )}
            >
              <kbd className="rounded bg-surface-1 px-1 py-[1px] font-display ring-1 ring-inset ring-edge-1">
                {MOD_ENTER}
              </kbd>
            </div>
          </div>

          <div className="mt-2 flex items-center gap-1.5">
            <button
              onClick={() => void (amendMode ? handleAmendCommit() : handleCommit())}
              disabled={amendMode ? (!message.trim() || busy) : !canCommit}
              className={cn(
                'group/btn relative flex h-[28px] flex-1 items-center justify-center gap-1.5 overflow-hidden rounded-lg',
                'font-display text-xs font-medium tracking-tight',
                'transition-all duration-200 ease-apple',
                (amendMode ? message.trim() && !busy : canCommit)
                  ? 'bg-accent text-bg-base hover:bg-accent-bright active:scale-[0.985]'
                  : 'bg-surface-1 text-fg-muted',
              )}
              title={amendMode ? `Amend last commit (${MOD_ENTER})` : (stagedCount === 0 ? 'Stage a file first' : `Commit (${MOD_ENTER})`)}
            >
              <Check size={12} strokeWidth={2.4} />
              <span className="relative">
                {amendMode ? 'Amend commit' : (canCommit ? `Commit ${stagedCount} ${stagedCount === 1 ? 'file' : 'files'}` : 'Commit')}
              </span>
            </button>
            {/* Amend toggle */}
            <button
              onClick={() => void handleToggleAmend()}
              title="Amend last commit"
              className={cn(
                'flex h-[28px] items-center gap-1 rounded-lg px-2 font-display text-2xs transition-all',
                amendMode
                  ? 'bg-accent/15 text-accent'
                  : 'bg-surface-1 text-fg-muted hover:text-fg-base hover:bg-surface-2',
              )}
            >
              <Pencil size={9} strokeWidth={2.2} /> Amend
            </button>
            {/* Signing switches live one click in: rarely changed, and
                remembered across sessions. The trigger lights while one is on. */}
            <Popover
              label="Commit options"
              trigger={<MoreHorizontal size={12} strokeWidth={2.2} />}
              triggerClassName={cn(
                'flex h-[28px] w-[28px] items-center justify-center rounded-lg transition-all',
                signCommits || signoffCommits
                  ? 'bg-accent/15 text-accent'
                  : 'bg-surface-1 text-fg-muted hover:bg-surface-2 hover:text-fg-base',
              )}
              width={240}
            >
              {() => (
                <>
                  <CommitOption
                    on={signCommits}
                    onClick={() => useGitUi.getState().setSignCommits(!signCommits)}
                    label="Sign commits (-S)"
                    hint="Uses your configured signing key"
                  />
                  <CommitOption
                    on={signoffCommits}
                    onClick={() => useGitUi.getState().setSignoffCommits(!signoffCommits)}
                    label="Add Signed-off-by (-s)"
                    hint="Appends a sign-off line with your name"
                  />
                </>
              )}
            </Popover>
          </div>
        </div>
      )}

      {/* Body */}
      {tab === 'changes' && (
      <div className="selectable flex-1 overflow-auto px-1.5 py-2">
        {!isTauri && (
          <div className="mx-1 mb-2 flex items-start gap-2 rounded-lg border border-status-warn/20 bg-status-warn/[0.06] px-2.5 py-2 font-display text-2xs leading-relaxed">
            <span className="mt-[3px] inline-flex h-1.5 w-1.5 shrink-0 animate-pulse-soft motion-reduce:animate-none rounded-full bg-status-warn" />
            <span className="min-w-0 text-fg-muted">
              <span className="font-medium text-status-warn">Web preview</span> —
              source control requires the Tauri shell.
            </span>
          </div>
        )}
        {error && (
          <ErrorNote
            error={error}
            onDismiss={opError ? () => setOpError(null) : undefined}
            className="mx-1 mb-2 text-xs"
          />
        )}
        {isTauri && !error && total === 0 && !loading && (
          <EmptyState isRepo={!!repoRoot} onInit={root ? handleInit : undefined} busy={busy} />
        )}
        {SECTION_ORDER.map((section) => {
          const rows = grouped[section];
          if (rows.length === 0) return null;
          return (
            <SectionBlock
              key={section}
              section={section}
              title={SECTION_LABEL[section]}
              count={rows.length}
              busy={busy}
              onStageAll={
                section === 'changes' || section === 'untracked'
                  ? () => handleStage(rows.map((r) => r.path))
                  : undefined
              }
              onUnstageAll={
                section === 'staged'
                  ? handleUnstageAll
                  : undefined
              }
              onStageEverything={
                section === 'changes' &&
                grouped.untracked.length > 0 &&
                rows.length > 0
                  ? handleStageAll
                  : undefined
              }
            >
              {rows.map((entry) => (
                <ChangeRow
                  key={`${section}-${entry.path}`}
                  entry={entry}
                  section={section}
                  busy={busy}
                  onOpen={handleOpen}
                  onStage={() => handleStage([entry.path])}
                  onUnstage={() => handleUnstage([entry.path])}
                  onCheckoutOurs={section === 'conflict' ? () => handleCheckoutOurs(entry.path) : undefined}
                  onCheckoutTheirs={section === 'conflict' ? () => handleCheckoutTheirs(entry.path) : undefined}
                  onResolve={
                    section === 'conflict' && root
                      ? () => openMerge(joinPath(root, entry.path), root)
                      : undefined
                  }
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    openContextMenu(entry, section, e.clientX, e.clientY);
                  }}
                />
              ))}
            </SectionBlock>
          );
        })}
      </div>
      )}

      {/* History — the same commits the standalone Git window shows, in the
          panel you already have open. */}
      {tab === 'history' && root && (
        <Suspense fallback={null}>
          <CommitHistory
            root={root}
            onAmend={() => {
              setTab('changes');
              if (!amendMode) void handleToggleAmend();
            }}
          />
        </Suspense>
      )}

      {/* Bottom stack: Changes and Stash always; the rest behind one
          disclosure. A tool opened from elsewhere (the command palette)
          shows the disclosure open so it isn't hidden. */}
      {isTauri && root && tab === 'changes' && (
        <GitToolRow
          icon={<FileText size={11} strokeWidth={2} />}
          label="Changes"
          count={total}
          onClick={() => useGitUi.getState().closeGitPanels()}
        />
      )}

      {/* Stash section */}
      {isTauri && root && tab === 'changes' && (
        <div className="shrink-0 border-t border-border-hairline">
          <div className="flex items-center pr-2.5 hover:bg-surface-1">
            <button
              onClick={() => setStashOpen((o) => !o)}
              aria-expanded={stashOpen}
              className="flex min-w-0 flex-1 items-center gap-1.5 py-1.5 pl-2.5 text-left"
            >
              {stashOpen ? <ChevronDown size={10} strokeWidth={2} className="text-fg-subtle" /> : <ChevronRight size={10} strokeWidth={2} className="text-fg-subtle" />}
              <Archive size={11} strokeWidth={2} className="text-fg-muted" />
              <span className="flex-1 font-display text-xs text-fg-muted">Saved for later (stash)</span>
              {stashes.length > 0 && (
                <span className="rounded-full bg-surface-2 px-1.5 font-display text-2xs tabular-nums text-fg-muted">{stashes.length}</span>
              )}
            </button>
            <button
              onClick={() => void handleStashPush()}
              disabled={stashBusy}
              title="Set all changes aside for later"
              className="flex h-5 items-center gap-0.5 rounded px-1.5 font-display text-2xs text-fg-muted hover:bg-surface-2 hover:text-fg-base disabled:opacity-40"
            >
              <Plus size={9} strokeWidth={2.5} /> Stash
            </button>
          </div>
          {stashOpen && (
            <div className="px-2 pb-1.5">
              {stashes.length === 0 ? (
                <p className="px-1 font-display text-2xs text-fg-muted">Nothing saved for later</p>
              ) : (
                <ul className="max-h-40 space-y-px overflow-y-auto">
                  {stashes.map((s) => (
                    <li key={s.index} className="group flex items-center gap-1.5 rounded px-1 py-[3px] hover:bg-surface-1">
                      <span className="w-5 shrink-0 font-mono text-2xs text-fg-muted">{s.index}</span>
                      <span className="flex-1 truncate font-display text-xs text-fg-base/80">{s.message}</span>
                      <span className="flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                        <button onClick={() => void handleStashPop(s.index)} title="Bring back and remove from the list" aria-label={`Pop stash ${s.index}`} disabled={stashBusy} className="text-fg-muted hover:text-accent disabled:opacity-40"><ArrowDownToLine size={11} strokeWidth={2} /></button>
                        <button onClick={() => void handleStashDrop(s.index)} title="Delete stash" aria-label={`Delete stash ${s.index}`} disabled={stashBusy} className="text-fg-muted hover:text-status-err disabled:opacity-40"><Trash2 size={11} strokeWidth={2} /></button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {isTauri && root && tab === 'changes' && (
        <GitToolRow
          icon={<MoreHorizontal size={11} strokeWidth={2} />}
          label="More git tools"
          open={showMoreTools}
          onClick={() => {
            if (showMoreTools) {
              setMoreToolsOpen(false);
              if (anyToolOpen) useGitUi.getState().closeGitPanels();
            } else setMoreToolsOpen(true);
          }}
        />
      )}
      {isTauri && root && tab === 'changes' && showMoreTools && (
        <Suspense fallback={null}>
          <GitToolSection
            icon={<GitPullRequest size={11} strokeWidth={2} />}
            label="Pull requests"
            open={prInline}
            onOpen={() => useGitUi.getState().openPrList()}
          >
            <PrPanel inline />
          </GitToolSection>
          <GitToolSection
            icon={<FolderTree size={11} strokeWidth={2} />}
            label="Worktrees"
            open={worktreesInline}
            onOpen={() => useGitUi.getState().setWorktreePanelOpen(true)}
          >
            <WorktreePanel inline />
          </GitToolSection>
          <GitToolSection
            icon={<ListOrdered size={11} strokeWidth={2} />}
            label="Rebase"
            open={rebaseInline}
            onOpen={() => useGitUi.getState().setRebasePanelOpen(true)}
          >
            <RebasePanel inline />
          </GitToolSection>
          <GitToolSection
            icon={<History size={11} strokeWidth={2} />}
            label="Undo history (reflog)"
            open={reflogInline}
            onOpen={() => useGitUi.getState().setReflogPanelOpen(true)}
          >
            <ReflogPanel inline />
          </GitToolSection>
          <GitToolSection
            icon={<Target size={11} strokeWidth={2} />}
            label="Find the commit that broke it"
            open={bisectInline}
            onOpen={() => useGitUi.getState().setBisectPanelOpen(true)}
          >
            <BisectPanel inline />
          </GitToolSection>
        </Suspense>
      )}

      {/* Tags */}
      {isTauri && root && tab === 'changes' && showMoreTools && (
        <div className="shrink-0 border-t border-border-hairline">
          <button
            onClick={() => setTagsOpen((o) => !o)}
            aria-expanded={tagsOpen}
            className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left hover:bg-surface-1"
          >
            {tagsOpen ? <ChevronDown size={10} strokeWidth={2} className="text-fg-subtle" /> : <ChevronRight size={10} strokeWidth={2} className="text-fg-subtle" />}
            <Tag size={11} strokeWidth={2} className="text-fg-muted" />
            <span className="flex-1 font-display text-xs text-fg-muted">Tags</span>
            {tags.length > 0 && (
              <span className="rounded-full bg-surface-2 px-1.5 font-display text-2xs tabular-nums text-fg-muted">{tags.length}</span>
            )}
          </button>
          {tagsOpen && (
            <div className="px-2 pb-1.5">
              <div className="mb-1.5 flex gap-1.5">
                <input
                  value={newTagName}
                  onChange={(e) => setNewTagName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void handleTagCreate(); }}
                  placeholder="v1.0.0 — tags HEAD"
                  aria-label="New tag name"
                  className="flex-1 rounded-md bg-surface-1 px-2 py-1 font-mono text-xs text-fg-base placeholder:text-fg-muted outline-none focus:ring-1 focus:ring-accent/40"
                />
                <button
                  onClick={() => void handleTagCreate()}
                  disabled={!newTagName.trim() || tagBusy}
                  title="Create tag at HEAD"
                  className="flex h-6 items-center gap-1 rounded-md bg-accent/10 px-2 font-display text-2xs text-accent hover:bg-accent/20 disabled:opacity-40"
                >
                  <Plus size={10} strokeWidth={2.5} /> Tag
                </button>
              </div>
              {tags.length === 0 ? (
                <p className="px-1 font-display text-2xs text-fg-muted">No tags</p>
              ) : (
                <ul className="max-h-40 space-y-px overflow-y-auto">
                  {tags.map((t) => (
                    <li key={t.name} className="group flex items-center gap-1.5 rounded px-1 py-[3px] hover:bg-surface-1">
                      <span className="flex-1 truncate font-mono text-xs text-fg-base/85" title={t.subject}>
                        {t.name}
                      </span>
                      <span className="shrink-0 font-mono text-2xs text-fg-muted">{t.head_short}</span>
                      <span className="flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                        <button onClick={() => void handleTagPush(t.name)} title="Push to origin" aria-label={`Push tag ${t.name} to origin`} disabled={tagBusy} className="text-fg-muted hover:text-accent disabled:opacity-40"><Upload size={10} strokeWidth={2} /></button>
                        <button onClick={() => void handleTagDelete(t.name)} title="Delete" aria-label={`Delete tag ${t.name}`} disabled={tagBusy} className="text-fg-muted hover:text-status-err disabled:opacity-40"><Trash2 size={10} strokeWidth={2} /></button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {/* Remotes */}
      {isTauri && root && tab === 'changes' && showMoreTools && (
        <div className="shrink-0 border-t border-border-hairline">
          <button
            onClick={() => setRemotesOpen((o) => !o)}
            aria-expanded={remotesOpen}
            className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left hover:bg-surface-1"
          >
            {remotesOpen ? <ChevronDown size={10} strokeWidth={2} className="text-fg-subtle" /> : <ChevronRight size={10} strokeWidth={2} className="text-fg-subtle" />}
            <Cloud size={11} strokeWidth={2} className="text-fg-muted" />
            <span className="flex-1 font-display text-xs text-fg-muted">Remotes</span>
            {remotes.length > 0 && (
              <span className="rounded-full bg-surface-2 px-1.5 font-display text-2xs tabular-nums text-fg-muted">{remotes.length}</span>
            )}
          </button>
          {remotesOpen && (
            <div className="px-2 pb-1.5">
              <div className="mb-1.5 flex gap-1.5">
                <input
                  value={newRemoteName}
                  onChange={(e) => setNewRemoteName(e.target.value)}
                  placeholder="name"
                  aria-label="New remote name"
                  className="w-16 shrink-0 rounded-md bg-surface-1 px-2 py-1 font-mono text-xs text-fg-base placeholder:text-fg-muted outline-none focus:ring-1 focus:ring-accent/40"
                />
                <input
                  value={newRemoteUrl}
                  onChange={(e) => setNewRemoteUrl(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void handleRemoteAdd(); }}
                  placeholder="url"
                  aria-label="New remote URL"
                  className="min-w-0 flex-1 rounded-md bg-surface-1 px-2 py-1 font-mono text-xs text-fg-base placeholder:text-fg-muted outline-none focus:ring-1 focus:ring-accent/40"
                />
                <button
                  onClick={() => void handleRemoteAdd()}
                  disabled={!newRemoteName.trim() || !newRemoteUrl.trim() || remoteBusy}
                  title="Add remote"
                  aria-label="Add remote"
                  className="flex h-6 shrink-0 items-center rounded-md bg-accent/10 px-1.5 text-accent hover:bg-accent/20 disabled:opacity-40"
                >
                  <Plus size={10} strokeWidth={2.5} />
                </button>
              </div>
              {remotes.length === 0 ? (
                <p className="px-1 font-display text-2xs text-fg-muted">No remotes</p>
              ) : (
                <ul className="max-h-40 space-y-px overflow-y-auto">
                  {remotes.map((r) => (
                    <li key={r.name} className="group flex items-center gap-1.5 rounded px-1 py-[3px] hover:bg-surface-1">
                      <span className="w-14 shrink-0 truncate font-mono text-xs text-fg-base/85">{r.name}</span>
                      <span className="min-w-0 flex-1 truncate font-mono text-2xs text-fg-muted" title={r.fetch_url}>
                        {r.fetch_url}
                      </span>
                      <span className="flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                        <button onClick={() => void handleRemoteSetUrl(r.name, r.fetch_url)} title="Change URL" aria-label={`Change URL of ${r.name}`} disabled={remoteBusy} className="text-fg-muted hover:text-fg-base disabled:opacity-40"><Pencil size={10} strokeWidth={2} /></button>
                        <button onClick={() => void handleRemoteRemove(r.name)} title="Remove" aria-label={`Remove remote ${r.name}`} disabled={remoteBusy} className="text-fg-muted hover:text-status-err disabled:opacity-40"><Trash2 size={10} strokeWidth={2} /></button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {/* Submodules — hidden entirely for the repos that have none. */}
      {isTauri && root && submodules.length > 0 && tab === 'changes' && (
        <div className="shrink-0 border-t border-border-hairline">
          <button
            onClick={() => setSubmodulesOpen((o) => !o)}
            aria-expanded={submodulesOpen}
            className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left hover:bg-surface-1"
          >
            {submodulesOpen ? <ChevronDown size={10} strokeWidth={2} className="text-fg-subtle" /> : <ChevronRight size={10} strokeWidth={2} className="text-fg-subtle" />}
            <Boxes size={11} strokeWidth={2} className="text-fg-muted" />
            <span className="flex-1 font-display text-xs text-fg-muted">Submodules</span>
            <span className="rounded-full bg-surface-2 px-1.5 font-display text-2xs tabular-nums text-fg-muted">{submodules.length}</span>
          </button>
          {submodulesOpen && (
            <ul className="max-h-40 space-y-px overflow-y-auto px-2 pb-1.5">
              {submodules.map((m) => (
                <li key={m.path} className="flex items-center gap-1.5 rounded px-1 py-[3px] hover:bg-surface-1">
                  <span className="min-w-0 flex-1 truncate font-mono text-xs text-fg-base/85" title={m.describe ?? undefined}>
                    {m.path}
                  </span>
                  <span className="shrink-0 font-mono text-2xs text-fg-muted">{m.head_short}</span>
                  {m.state !== 'ok' && (
                    <span
                      className={cn(
                        'shrink-0 rounded px-1 font-display text-2xs',
                        m.state === 'conflict' ? 'text-status-err' : 'text-status-warn',
                      )}
                      title={
                        m.state === 'uninitialized'
                          ? 'not checked out — run git submodule update --init'
                          : m.state === 'out-of-sync'
                            ? "checked out at a commit the superproject doesn't record"
                            : 'merge conflict'
                      }
                    >
                      {m.state}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {contextMenu && (
        <ChangeContextMenu
          entry={contextMenu.entry}
          section={contextMenu.section}
          x={contextMenu.x}
          y={contextMenu.y}
          onClose={closeContextMenu}
          onOpenFile={() => handleOpen(contextMenu.entry)}
          onOpenDiff={() =>
            setDiffTarget({
              entry: contextMenu.entry,
              section: contextMenu.section,
            })
          }
          onStage={() => handleStage([contextMenu.entry.path])}
          onUnstage={() => handleUnstage([contextMenu.entry.path])}
          onDiscard={() =>
            setDiscardTarget({
              entry: contextMenu.entry,
              section: contextMenu.section,
            })
          }
          onCopyPath={() => copyToClipboard(absolutePath(contextMenu.entry.path), 'Path')}
          onCopyRelativePath={() => copyToClipboard(contextMenu.entry.path, 'Relative path')}
        />
      )}

      {diffTarget && root && (
        <DiffViewer
          root={root}
          entry={diffTarget.entry}
          section={diffTarget.section}
          onClose={() => setDiffTarget(null)}
        />
      )}

      {discardTarget && (
        <DiscardDialog
          entry={discardTarget.entry}
          section={discardTarget.section}
          onConfirm={async () => {
            const t = discardTarget;
            setDiscardTarget(null);
            await handleDiscard(t.entry, t.section);
          }}
          onCancel={() => setDiscardTarget(null)}
        />
      )}
    </div>
  );
}

/** One row of the bottom stack: chevron slot, icon, label, optional count.
 *  Styled to match the stash / tags / remotes rows it sits beside. */
function GitToolRow({
  icon,
  label,
  count,
  open,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  count?: number;
  /** Omitted for the rows that don't expand (Changes). */
  open?: boolean;
  onClick: () => void;
}) {
  return (
    <div className="shrink-0 border-t border-border-hairline">
      <button
        onClick={onClick}
        aria-expanded={open}
        className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left hover:bg-surface-1"
      >
        {open === undefined ? (
          <span aria-hidden className="w-2.5 shrink-0" />
        ) : open ? (
          <ChevronDown size={10} strokeWidth={2} className="text-fg-subtle" />
        ) : (
          <ChevronRight size={10} strokeWidth={2} className="text-fg-subtle" />
        )}
        <span className="shrink-0 text-fg-muted">{icon}</span>
        <span className="flex-1 font-display text-xs text-fg-muted">{label}</span>
        {count !== undefined && count > 0 && (
          <span className="rounded-full bg-surface-2 px-1.5 font-display text-2xs tabular-nums text-fg-muted">{count}</span>
        )}
      </button>
    </div>
  );
}

/** A git tool as an accordion section. Collapsed it is a `GitToolRow`; open,
 *  the panel supplies its own (compact) header, so the row steps aside. */
function GitToolSection({
  icon,
  label,
  open,
  onOpen,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  open: boolean;
  onOpen: () => void;
  children: React.ReactNode;
}) {
  if (open) return <>{children}</>;
  return <GitToolRow icon={icon} label={label} open={false} onClick={onOpen} />;
}

/** On/off row for a commit flag (`-S`, `-s`) in the commit-options menu. */
function CommitOption({
  on,
  onClick,
  label,
  hint,
}: {
  on: boolean;
  onClick: () => void;
  label: string;
  hint: string;
}) {
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={on}
      onClick={onClick}
      className="flex w-full items-start gap-2 rounded-md px-2.5 py-1.5 text-left font-display text-xs text-fg-base transition-colors hover:bg-bg-hover"
    >
      <span className="mt-px flex h-3.5 w-3.5 shrink-0 items-center justify-center text-accent">
        {on && <Check size={12} strokeWidth={2.4} />}
      </span>
      <span className="min-w-0">
        <span className="block">{label}</span>
        <span className="mt-0.5 block text-2xs text-fg-muted">{hint}</span>
      </span>
    </button>
  );
}

function SectionBlock({
  section,
  title,
  count,
  busy,
  onStageAll,
  onUnstageAll,
  onStageEverything,
  children,
}: {
  section: Section;
  title: string;
  count: number;
  busy: boolean;
  onStageAll?: () => void;
  onUnstageAll?: () => void;
  /** Shown on the `changes` header when there are also untracked rows below. */
  onStageEverything?: () => void;
  children: React.ReactNode;
}) {
  const accent = sectionAccent(section);
  return (
    <div className="group/section mb-2.5">
      <div className="flex items-center justify-between gap-1 px-2 pb-1 pt-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            aria-hidden
            className={cn(
              'h-1.5 w-1.5 shrink-0 rounded-full',
              accent.dot,
              accent.pulse && 'animate-pulse-soft motion-reduce:animate-none',
            )}
          />
          <span
            className={cn(
              'truncate font-display text-xs font-medium',
              accent.label,
            )}
          >
            {title}
          </span>
          <span
            className={cn(
              'inline-flex h-[14px] min-w-[15px] items-center justify-center rounded-full px-[4px]',
              'font-display text-2xs font-semibold leading-none tabular-nums',
              'bg-surface-1 text-fg-muted ring-1 ring-inset ring-edge-1',
            )}
          >
            {count}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity duration-150 group-hover/section:opacity-100 focus-within:opacity-100">
          {onStageEverything && (
            <SectionAction
              icon={<Plus size={11} strokeWidth={2.2} />}
              label="Stage all changes (including untracked)"
              disabled={busy}
              onClick={onStageEverything}
            />
          )}
          {onStageAll && (
            <SectionAction
              icon={<Plus size={11} strokeWidth={2.2} />}
              label={
                section === 'untracked'
                  ? 'Stage all untracked'
                  : 'Stage all changes'
              }
              disabled={busy}
              onClick={onStageAll}
            />
          )}
          {onUnstageAll && (
            <SectionAction
              icon={<Minus size={11} strokeWidth={2.2} />}
              label="Unstage all"
              disabled={busy}
              onClick={onUnstageAll}
            />
          )}
        </div>
      </div>
      <div className="space-y-[1px]">{children}</div>
    </div>
  );
}

function SectionAction({
  icon,
  label,
  onClick,
  disabled,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={cn(
        'flex h-[18px] w-[18px] items-center justify-center rounded-md text-fg-muted transition-all duration-150 ease-apple',
        'hover:bg-surface-2 hover:text-fg-base',
        'active:scale-[0.9]',
        'disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:shadow-none',
      )}
    >
      {icon}
    </button>
  );
}

/** Small illustrative empty-state mark + line of copy. */
function EmptyState({
  isRepo,
  onInit,
  busy,
}: {
  isRepo: boolean;
  /** Offered when the folder isn't a repo: runs `git init` there. */
  onInit?: () => void;
  busy?: boolean;
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-2 py-8 text-center">
      {/* A trio of stacked rings — pure CSS, no asset. Reads as "all clean". */}
      <div className="relative h-9 w-9">
        <span
          aria-hidden
          className="absolute inset-0 rounded-full ring-1 ring-edge-2"
        />
        <span
          aria-hidden
          className="absolute inset-[6px] rounded-full ring-1 ring-edge-1"
        />
        <span
          aria-hidden
          className="absolute inset-[12px] flex items-center justify-center rounded-full bg-accent-soft ring-1 ring-inset ring-accent/20"
        >
          {isRepo ? (
            <Check size={9} strokeWidth={2.4} className="text-accent-bright/80" />
          ) : (
            <X size={9} strokeWidth={2.4} className="text-fg-subtle" />
          )}
        </span>
      </div>
      <div className="space-y-0.5">
        <p className="font-display text-xs font-medium tracking-tight text-fg-base/85">
          {isRepo ? 'Working tree clean' : "This folder isn't tracked yet"}
        </p>
        <p className="font-display text-2xs leading-relaxed text-fg-muted">
          {isRepo
            ? 'Every change committed. Make an edit to see it here.'
            : 'Start tracking changes with git to see edits, commit and sync.'}
        </p>
      </div>
      {!isRepo && onInit && (
        <Button size="sm" variant="primary" onClick={onInit} disabled={busy}>
          Start tracking changes
        </Button>
      )}
    </div>
  );
}

function ChangeRow({
  entry,
  section,
  busy,
  onOpen,
  onStage,
  onUnstage,
  onCheckoutOurs,
  onCheckoutTheirs,
  onResolve,
  onContextMenu,
}: {
  entry: GitChangeEntry;
  section: Section;
  busy: boolean;
  onOpen: (e: GitChangeEntry) => void;
  onStage: () => void;
  onUnstage: () => void;
  onCheckoutOurs?: () => void;
  onCheckoutTheirs?: () => void;
  onResolve?: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
}) {
  const name = basename(entry.path);
  const folder = dirname(entry.path);
  const { Icon, color } = fileIcon(name);

  const canStage = section === 'changes' || section === 'untracked';
  const canUnstage = section === 'staged';
  const isConflict = section === 'conflict';

  const chip = statusChipTone(entry.status);

  return (
    <div
      onContextMenu={onContextMenu}
      className={cn(
        'group/row relative flex h-[28px] w-full items-center gap-1.5 rounded-md pr-1.5 font-display text-sm tracking-tight',
        'transition-colors duration-150 ease-apple',
        'hover:bg-surface-1',
      )}
    >
      {/* Left accent rail — slides in on hover. A 2px ribbon, scale-y'd from 0
          to 1 so it animates rather than blinks. */}
      <span
        aria-hidden
        className={cn(
          'pointer-events-none absolute left-0 top-1/2 h-3 w-[2px] -translate-y-1/2 rounded-r-full',
          'origin-center scale-y-0 bg-accent-bright/55 transition-transform duration-200 ease-apple',
          'group-hover/row:scale-y-100',
        )}
      />

      <button
        type="button"
        onClick={() => onOpen(entry)}
        className="flex min-w-0 flex-1 items-center gap-1.5 truncate pl-2.5 text-left"
        title={entry.path}
      >
        <Icon
          size={13}
          strokeWidth={1.7}
          style={{ color }}
          className="shrink-0 opacity-90 transition-opacity duration-150 group-hover/row:opacity-100"
        />
        <span className="truncate text-fg-base/85 group-hover/row:text-fg-base">
          {name}
        </span>
        {folder && (
          <span
            className="truncate text-2xs text-fg-muted"
            title={folder}
          >
            {folder}
          </span>
        )}
      </button>

      {/* Hover actions */}
      <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity duration-150 group-hover/row:opacity-100 focus-within:opacity-100">
        {canUnstage && (
          <RowAction
            icon={<Minus size={11} strokeWidth={2.4} />}
            label="Unstage"
            disabled={busy}
            onClick={onUnstage}
          />
        )}
        {canStage && (
          <RowAction
            icon={<Plus size={11} strokeWidth={2.4} />}
            label="Stage"
            disabled={busy}
            onClick={onStage}
          />
        )}
        {isConflict && onResolve && (
          <RowAction
            icon={<GitMerge size={11} strokeWidth={2.2} />}
            label="Resolve conflicts"
            disabled={busy}
            onClick={onResolve}
          />
        )}
        {isConflict && onCheckoutOurs && (
          <RowAction
            icon={<span className="font-display text-2xs font-bold">O</span>}
            label="Keep my version (ours)"
            disabled={busy}
            onClick={onCheckoutOurs}
          />
        )}
        {isConflict && onCheckoutTheirs && (
          <RowAction
            icon={<span className="font-display text-2xs font-bold">T</span>}
            label="Take their version (theirs)"
            disabled={busy}
            onClick={onCheckoutTheirs}
          />
        )}
      </div>

      {/* Status pill — a tinted micro-chip, replaces the bare letter. */}
      <span
        className={cn(
          'flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-[4px]',
          'font-mono text-2xs font-semibold tabular-nums leading-none ring-1 ring-inset',
          chip.bg,
          chip.text,
          chip.ring,
        )}
        title={`status: ${entry.status}`}
      >
        {entry.status}
      </span>
    </div>
  );
}

function RowAction({
  icon,
  label,
  onClick,
  disabled,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={cn(
        'flex h-[20px] w-[20px] items-center justify-center rounded-md text-fg-muted',
        'transition-all duration-150 ease-apple',
        'hover:bg-surface-3 hover:text-accent-bright',
        'active:scale-[0.9]',
        'disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-fg-muted disabled:hover:shadow-none',
      )}
    >
      {icon}
    </button>
  );
}

// ── PanelTab ────────────────────────────────────────────────────────────────

/** One half of the Changes / History switch. Styled like the Agents panel's
 *  tabs, which is the other two-way switch in the sidebar. */
function PanelTab({
  active,
  onClick,
  count,
  children,
}: {
  active: boolean;
  onClick: () => void;
  /** Shown as a pill when there is something to count. */
  count?: number;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1',
        'font-display text-xs font-medium tracking-tight',
        'transition-all duration-150 ease-apple',
        active
          ? 'bg-accent/15 text-accent ring-1 ring-inset ring-accent/30'
          : 'text-fg-muted hover:bg-surface-2 hover:text-fg-base',
      )}
    >
      <span className="truncate">{children}</span>
      {count !== undefined && count > 0 && (
        <span
          className={cn(
            'shrink-0 rounded-full px-1.5 font-display text-2xs tabular-nums',
            active ? 'bg-accent/20 text-accent' : 'bg-surface-2 text-fg-muted',
          )}
        >
          {count}
        </span>
      )}
    </button>
  );
}

// ── ChangeContextMenu ───────────────────────────────────────────────────────

function ChangeContextMenu({
  entry,
  section,
  x,
  y,
  onClose,
  onOpenFile,
  onOpenDiff,
  onStage,
  onUnstage,
  onDiscard,
  onCopyPath,
  onCopyRelativePath,
}: {
  entry: GitChangeEntry;
  section: Section;
  x: number;
  y: number;
  onClose: () => void;
  onOpenFile: () => void;
  onOpenDiff: () => void;
  onStage: () => void;
  onUnstage: () => void;
  onDiscard: () => void;
  onCopyPath: () => void;
  onCopyRelativePath: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const menuKeys = useMenuFocus(menuRef);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    setPos({
      x: x + width > vw ? Math.max(0, vw - width - 8) : x,
      y: y + height > vh ? Math.max(0, vh - height - 8) : y,
    });
  }, [x, y]);

  useEffect(() => {
    const onMouse = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onMouse, { capture: true });
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onMouse, { capture: true });
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const canStage = section === 'changes' || section === 'untracked';
  const canUnstage = section === 'staged';
  // Discard is destructive — only meaningful for live worktree changes and
  // untracked files. Staged entries should be unstaged first; conflicts need
  // resolution in the editor.
  const canDiscard = section === 'changes' || section === 'untracked';
  const canDiff = section !== 'conflict';

  const item = (
    icon: React.ReactNode,
    label: string,
    action: () => void,
    danger = false,
  ) => (
    <button
      key={label}
      type="button"
      role="menuitem"
      onClick={() => {
        action();
        onClose();
      }}
      className={cn(
        'group/item flex w-full items-center gap-2.5 rounded-md px-2.5 py-[6px]',
        'font-display text-sm tracking-tight transition-colors duration-100',
        danger
          ? 'text-status-err/85 hover:bg-status-err/[0.10] hover:text-status-err'
          : 'text-fg-base/85 hover:bg-surface-2 hover:text-fg-base',
      )}
    >
      <span
        className={cn(
          'flex h-3.5 w-3.5 shrink-0 items-center justify-center',
          danger ? 'text-status-err/70' : 'text-fg-subtle group-hover/item:text-fg-base/85',
        )}
      >
        {icon}
      </span>
      <span className="flex-1 text-left">{label}</span>
    </button>
  );

  const sep = (
    <div
      aria-hidden
      className="my-1 h-px bg-edge-1"
    />
  );

  return createPortal(
    <div
      ref={menuRef}
      style={{ left: pos.x, top: pos.y }}
      className={cn(
        'fixed z-[9999] min-w-[212px] rounded-xl p-1.5',
        'border border-border-strong bg-bg-panel',
        'shadow-sheet animate-fade-in motion-reduce:animate-none',
      )}
      role="menu"
      aria-label={`Source control actions for ${entry.path}`}
      onKeyDown={menuKeys.onKeyDown}
    >
      {/* Tiny header strip showing what we're acting on. */}
      <div className="mx-1 mb-1 mt-0.5 flex items-center gap-1.5 truncate font-display text-2xs text-fg-muted">
        <span
          aria-hidden
          className={cn(
            'h-1 w-1 shrink-0 rounded-full',
            sectionAccent(section).dot,
          )}
        />
        <span className="truncate">{SECTION_LABEL[section]}</span>
      </div>
      {item(<FileText size={12} strokeWidth={2} />, 'Open file', onOpenFile)}
      {canDiff &&
        item(<GitCompare size={12} strokeWidth={2} />, 'Open changes', onOpenDiff)}
      {sep}
      {canStage &&
        item(<Plus size={12} strokeWidth={2.2} />, 'Stage changes', onStage)}
      {canUnstage &&
        item(<Minus size={12} strokeWidth={2.2} />, 'Unstage changes', onUnstage)}
      {canDiscard &&
        item(<Trash2 size={12} strokeWidth={2} />, 'Discard changes', onDiscard, true)}
      {sep}
      {item(<Copy size={12} strokeWidth={2} />, 'Copy path', onCopyPath)}
      {item(<Copy size={12} strokeWidth={2} />, 'Copy relative path', onCopyRelativePath)}
    </div>,
    document.body,
  );
}

// ── DiffViewer ──────────────────────────────────────────────────────────────

/** Pick the diff scope that best matches the entry's state. */
function scopeFor(section: Section): GitDiffScope {
  switch (section) {
    case 'staged':
      return 'staged';
    case 'changes':
    case 'untracked':
    case 'conflict':
    default:
      return 'worktree';
  }
}

function DiffViewer({
  root,
  entry,
  section,
  onClose,
}: {
  root: string;
  entry: GitChangeEntry;
  section: Section;
  onClose: () => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // Untracked rows have no git history — we fall back to the file's contents
  // so the user still gets a visual representation of "what would be added".
  const isUntracked = section === 'untracked';
  const sheetRef = useRef<HTMLDivElement>(null);
  useFocusTrap(sheetRef);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setText(null);

    const load = async () => {
      try {
        if (isUntracked) {
          const content = await fsReadFile(joinPath(root, entry.path));
          if (!cancelled) setText(content);
        } else {
          const diff = await gitDiff(root, scopeFor(section), entry.path);
          if (!cancelled) setText(diff);
        }
      } catch (e) {
        if (!cancelled) setError(String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [root, entry.path, section, isUntracked]);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const empty = !loading && !error && (text == null || text.length === 0);
  const stats = !loading && !error && text ? diffStats(text) : null;
  const segments = pathSegments(entry.path);
  const fileName = segments[segments.length - 1] ?? entry.path;
  const folderSegments = segments.slice(0, -1);

  // Scope pill tone — visually echoes the section dot.
  const scopeTone = isUntracked
    ? { bg: 'bg-fg-muted/15', text: 'text-fg-muted', ring: 'ring-fg-muted/20' }
    : section === 'staged'
      ? {
          bg: 'bg-status-ok/12',
          text: 'text-status-ok',
          ring: 'ring-status-ok/25',
        }
      : {
          bg: 'bg-status-warn/12',
          text: 'text-status-warn',
          ring: 'ring-status-warn/25',
        };
  const scopeLabel = isUntracked
    ? 'Untracked'
    : section === 'staged'
      ? 'Staged'
      : 'Working tree';

  return createPortal(
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-scrim-2 p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        aria-label={`Changes in ${entry.path}`}
        className={cn(
          'flex h-full max-h-[82vh] w-full max-w-[1000px] flex-col overflow-hidden rounded-window',
          'border border-border-strong bg-bg-panel',
          'shadow-sheet animate-sheet-in motion-reduce:animate-none',
        )}
      >
        {/* Header: scope pill, breadcrumb path, close. */}
        <div className="relative flex shrink-0 items-center gap-2 border-b border-border-hairline px-4 py-3">
          <span
            className={cn(
              'flex shrink-0 items-center gap-1.5 rounded-full px-2 py-[3px] ring-1 ring-inset',
              'font-display text-2xs font-medium',
              scopeTone.bg,
              scopeTone.text,
              scopeTone.ring,
            )}
          >
            <GitCompare size={9} strokeWidth={2.3} />
            {scopeLabel}
          </span>
          <div
            className="flex min-w-0 flex-1 items-center gap-1 truncate font-display text-sm tracking-tight"
            title={entry.path}
          >
            {folderSegments.length > 0 && (
              <span className="flex min-w-0 items-center gap-1 truncate text-fg-muted">
                {folderSegments.map((seg, i) => (
                  <span key={`${seg}-${i}`} className="flex shrink-0 items-center gap-1">
                    <span className="truncate">{seg}</span>
                    <ChevronRight
                      size={10}
                      strokeWidth={2}
                      className="shrink-0 text-fg-subtle/45"
                    />
                  </span>
                ))}
              </span>
            )}
            <span className="truncate font-medium text-fg-base/95">{fileName}</span>
          </div>
          {stats && (stats.added > 0 || stats.removed > 0) && (
            <div className="flex shrink-0 items-center gap-1.5 font-mono text-2xs tabular-nums">
              {stats.added > 0 && (
                <span className="rounded-md bg-status-ok/12 px-1.5 py-[2px] text-status-ok ring-1 ring-inset ring-status-ok/25">
                  +{stats.added}
                </span>
              )}
              {stats.removed > 0 && (
                <span className="rounded-md bg-status-err/12 px-1.5 py-[2px] text-status-err ring-1 ring-inset ring-status-err/25">
                  −{stats.removed}
                </span>
              )}
            </div>
          )}
          <button
            onClick={onClose}
            className={cn(
              'flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-fg-muted',
              'transition-all duration-150 ease-apple',
              'hover:bg-surface-2 hover:text-fg-base',
              'active:scale-[0.92]',
            )}
            aria-label="Close diff"
            title="Close (Esc)"
          >
            <X size={12} strokeWidth={2.2} />
          </button>
        </div>

        {/* Body */}
        <div className="selectable min-h-0 flex-1 overflow-auto bg-bg-base font-mono text-xs leading-[1.55]">
          {loading && (
            <div className="flex items-center gap-2 px-4 py-4 text-fg-muted">
              <RefreshCw size={11} strokeWidth={2} className="animate-spin-slow motion-reduce:animate-none" />
              <span className="font-display tracking-tight">Loading diff…</span>
            </div>
          )}
          {error && <ErrorNote error={error} className="m-4" />}
          {empty && (
            <div className="flex flex-col items-center gap-2.5 px-4 py-12 text-center">
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-accent-soft ring-1 ring-inset ring-accent/15">
                <Check size={13} strokeWidth={2.2} className="text-accent-bright/80" />
              </div>
              <p className="font-display text-xs font-medium tracking-tight text-fg-base/85">
                No differences
              </p>
              <p className="font-display text-2xs text-fg-muted">
                This file matches the {scopeLabel.toLowerCase()} reference.
              </p>
            </div>
          )}
          {!loading && !error && text && (
            <DiffLines text={text} untracked={isUntracked} />
          )}
        </div>

        {/* Footer hint */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border-hairline bg-bg-chrome px-4 py-2 font-display text-2xs text-fg-muted">
          <span className="tracking-tight">
            {isUntracked
              ? 'New file — showing contents as additions.'
              : section === 'staged'
                ? 'Comparing index against HEAD.'
                : 'Comparing working tree against index.'}
          </span>
          <span className="flex items-center gap-1">
            <kbd className="rounded bg-surface-1 px-1 py-[1px] ring-1 ring-inset ring-edge-1">
              Esc
            </kbd>
            to close
          </span>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Render a unified-diff (or untracked file's contents) with a left line-number
 * gutter, faint full-row tints on additions/removals, and a distinct hunk band.
 *
 * Layout is `[gutter | content]`, each line its own grid row so wide lines
 * scroll horizontally without breaking the gutter alignment.
 */
function DiffLines({ text, untracked }: { text: string; untracked: boolean }) {
  const lines = text.split('\n');
  return (
    <div className="grid grid-cols-[auto_1fr] font-mono text-xs leading-[1.55]">
      {lines.map((line, i) => {
        let kind:
          | 'add'
          | 'del'
          | 'hunk'
          | 'meta'
          | 'header'
          | 'context'
          | 'untracked' = 'context';
        if (untracked) kind = 'untracked';
        else if (line.startsWith('+++') || line.startsWith('---')) kind = 'header';
        else if (line.startsWith('@@')) kind = 'hunk';
        else if (line.startsWith('+')) kind = 'add';
        else if (line.startsWith('-')) kind = 'del';
        else if (line.startsWith('diff ') || line.startsWith('index '))
          kind = 'meta';

        const tone =
          kind === 'add' || kind === 'untracked'
            ? 'bg-status-ok/[0.07] text-status-ok/95'
            : kind === 'del'
              ? 'bg-status-err/[0.07] text-status-err/95'
              : kind === 'hunk'
                ? 'bg-accent-soft text-accent-bright ring-1 ring-inset ring-accent/15'
                : kind === 'meta'
                  ? 'text-fg-muted'
                  : kind === 'header'
                    ? 'text-fg-muted'
                    : 'text-fg-base/80';

        const marker =
          kind === 'add' || kind === 'untracked'
            ? '+'
            : kind === 'del'
              ? '−'
              : ' ';

        return (
          <div key={i} className="contents">
            <span
              className={cn(
                'select-none px-3 text-right text-2xs tabular-nums',
                'border-r border-edge-1',
                kind === 'hunk' ? 'text-accent/60' : 'text-fg-muted',
                kind === 'add' && 'bg-status-ok/[0.04]',
                kind === 'del' && 'bg-status-err/[0.04]',
                kind === 'untracked' && 'bg-status-ok/[0.03]',
              )}
            >
              {i + 1}
            </span>
            <pre
              className={cn(
                'm-0 whitespace-pre px-3',
                tone,
              )}
            >
              <span className="mr-2 inline-block w-[10px] text-fg-muted">
                {marker}
              </span>
              {kind === 'untracked' ? line || ' ' : line || ' '}
            </pre>
          </div>
        );
      })}
    </div>
  );
}

// ── DiscardDialog ───────────────────────────────────────────────────────────

function DiscardDialog({
  entry,
  section,
  onConfirm,
  onCancel,
}: {
  entry: GitChangeEntry;
  section: Section;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
      // Enter on a focused button is that button's own click (Cancel stays Cancel).
      if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) onConfirm();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onConfirm, onCancel]);

  const isUntracked = section === 'untracked';
  const name = basename(entry.path);
  const sheetRef = useRef<HTMLDivElement>(null);
  useFocusTrap(sheetRef);
  const folder = dirname(entry.path);

  return createPortal(
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-scrim-2 p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        ref={sheetRef}
        role="alertdialog"
        aria-modal="true"
        tabIndex={-1}
        aria-label={`Discard changes to ${name}`}
        className={cn(
          'w-[420px] max-w-full overflow-hidden rounded-window',
          'border border-border-strong bg-bg-panel',
          'shadow-sheet animate-sheet-in motion-reduce:animate-none',
        )}
      >
        <div className="relative px-5 pt-5 pb-4">
          <div className="flex items-start gap-3.5">
            {/* Soft red puck — concentric tinted rings, single AlertCircle at center. */}
            <div className="relative h-10 w-10 shrink-0">
              <span
                aria-hidden
                className="absolute inset-0 rounded-full bg-status-err/[0.06] ring-1 ring-inset ring-status-err/15"
              />
              <span
                aria-hidden
                className="absolute inset-[5px] flex items-center justify-center rounded-full bg-status-err/15 ring-1 ring-inset ring-status-err/30"
              >
                <AlertCircle
                  size={14}
                  strokeWidth={2.2}
                  className="text-status-err"
                />
              </span>
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-display text-base font-semibold tracking-tight text-fg-base">
                {isUntracked ? 'Delete untracked file?' : 'Discard local changes?'}
              </p>
              <p className="mt-1.5 font-display text-xs leading-relaxed text-fg-muted">
                {isUntracked
                  ? 'This file will be permanently removed from disk. It is not in git history and cannot be recovered.'
                  : 'Local edits to this file will be reverted to HEAD. This action cannot be undone.'}
              </p>
              {/* Path chip — mono, tinted, with directory prefix in subtle text. */}
              <div className="mt-3 flex items-center gap-1 truncate rounded-md bg-bg-base px-2 py-1.5 font-mono text-2xs ring-1 ring-inset ring-edge-1">
                {folder && (
                  <span className="shrink truncate text-fg-muted" title={folder}>
                    {folder}
                  </span>
                )}
                {folder && (
                  <ChevronRight
                    size={9}
                    strokeWidth={2}
                    className="shrink-0 text-fg-subtle/50"
                  />
                )}
                <span className="truncate font-semibold text-fg-base/95">{name}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-1.5 border-t border-border-hairline bg-bg-chrome px-4 py-3">
          <button
            onClick={onCancel}
            className={cn(
              'rounded-md px-3.5 py-1.5 font-display text-xs font-medium tracking-tight text-fg-muted',
              'transition-all duration-150 ease-apple',
              'hover:bg-surface-2 hover:text-fg-base active:scale-[0.985]',
            )}
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            className={cn(
              'group/destruct relative overflow-hidden rounded-md px-3.5 py-1.5',
              'font-display text-xs font-semibold tracking-tight text-bg-base',
              'bg-status-err hover:bg-status-err/90',
              'transition-all duration-150 ease-apple',
              'active:scale-[0.985]',
            )}
          >
            <span className="relative inline-flex items-center gap-1.5">
              <Trash2 size={11} strokeWidth={2.2} />
              Discard
            </span>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
