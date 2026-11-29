import { createPortal } from 'react-dom';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ChevronRight,
  ChevronsDownUp,
  FilePlus,
  FolderPlus,
  FolderOpen,
  Search,
  AlertCircle,
  X,
} from 'lucide-react';
import {
  fsDefaultRoot,
  fsPickFolder,
  fsReadDir,
  fsWatchStart,
  fsWatchStop,
  fsWriteFile,
  fsRename,
  fsDelete,
  fsReveal,
  fsCreateDir,
  isTauri,
  ptyWrite,
  type FsEntry,
} from '../lib/tauri';
import { fileIcon, folderIcon, MOCHA } from '../lib/fileIcons';
import { useFiles } from '../state/files';
import { useGit, normPathKey, isIgnoredPath, type GitDecoration } from '../state/git';
import { useWorkspace } from '../state/workspace';
import { formatBinding } from '../state/shortcuts';
import { cn } from '../lib/cn';
import { useFocusTrap, useMenuFocus } from '../lib/focus';
import { Button, Input } from './ui';
import { copyText } from '../lib/clipboard';

/** "⌥" on a Mac, "Alt+" elsewhere, for the paste-path click hint. */
const ALT_PREFIX = formatBinding({ code: 'KeyX', ctrl: false, shift: false, alt: true, meta: false }).slice(0, -1);

interface NodeState {
  loading: boolean;
  error?: string;
  children?: FsEntry[];
  expanded: boolean;
}

interface ContextMenuState {
  entry: FsEntry;
  x: number;
  y: number;
  isRoot?: boolean;
}

interface CreatingState {
  parentPath: string;
  kind: 'file' | 'dir';
  value: string;
}

interface RenamingState {
  entry: FsEntry;
  value: string;
}

// Derive path separator from a path string.
function pathSep(p: string): string {
  return p.includes('\\') ? '\\' : '/';
}

// Cross-platform parent directory.
function parentDir(p: string): string {
  const cleaned = p.replace(/[\\/]+$/, '');
  const idx = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'));
  return idx > 0 ? cleaned.slice(0, idx) : cleaned;
}

export function FileTree() {
  const { root, setRoot, showHidden } = useFiles();
  const addTab = useWorkspace((s) => s.addTab);
  const openFile = useWorkspace((s) => s.openFile);

  const pasteIntoActiveTerminal = useCallback(async (snippet: string) => {
    const { tabs, activeTabId } = useWorkspace.getState();
    const active = tabs.find((t) => t.id === activeTabId);
    if (!active?.ptyId) return;
    try {
      await ptyWrite(active.ptyId, snippet);
    } catch {
      /* terminal may be closing */
    }
  }, []);

  const [nodes, setNodes] = useState<Record<string, NodeState>>({});
  const nodesRef = useRef(nodes);
  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);
  const [rootError, setRootError] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Context menu + dialog state
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [creating, setCreating] = useState<CreatingState | null>(null);
  const [renaming, setRenaming] = useState<RenamingState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FsEntry | null>(null);

  useEffect(() => {
    if (root) return;
    if (!isTauri) {
      setRoot('/', { remember: false });
      return;
    }
    void fsDefaultRoot()
      .then((r) => setRoot(r, { remember: false }))
      .catch((e) => setRootError(String(e)));
  }, [root, setRoot]);

  const ensureLoaded = useCallback(
    async (path: string, force = false) => {
      setNodes((prev) => {
        const cur = prev[path];
        if (!force && cur?.children) return prev;
        return {
          ...prev,
          [path]: { ...(cur ?? { expanded: true }), loading: true, error: undefined },
        };
      });
      try {
        const entries = isTauri ? await fsReadDir(path) : [];
        setNodes((prev) => ({
          ...prev,
          [path]: {
            expanded: prev[path]?.expanded ?? true,
            loading: false,
            children: entries,
          },
        }));
      } catch (err) {
        setNodes((prev) => ({
          ...prev,
          [path]: {
            expanded: prev[path]?.expanded ?? true,
            loading: false,
            error: String(err),
          },
        }));
      }
    },
    [],
  );

  useEffect(() => {
    if (!root) return;
    void ensureLoaded(root);
  }, [root, ensureLoaded]);

  useEffect(() => {
    if (!isTauri || !root) return;
    let active = true;
    let pending: ReturnType<typeof setTimeout> | null = null;
    let unlisten: (() => void) | null = null;
    let watchId: string | null = null;

    const refreshExpanded = () => {
      pending = null;
      if (!active) return;
      const paths = Object.entries(nodesRef.current)
        .filter(([, st]) => st.expanded && st.children)
        .map(([p]) => p);
      for (const p of paths) {
        void ensureLoaded(p, true);
      }
    };

    const onChange = () => {
      if (pending) clearTimeout(pending);
      pending = setTimeout(refreshExpanded, 120);
    };

    void fsWatchStart(root, onChange)
      .then((res) => {
        if (!active) {
          res.unlisten();
          void fsWatchStop(res.watchId);
          return;
        }
        watchId = res.watchId;
        unlisten = res.unlisten;
      })
      .catch(() => {
        /* Watcher unavailable; tree still works via manual refresh. */
      });

    return () => {
      active = false;
      if (pending) clearTimeout(pending);
      unlisten?.();
      if (watchId) void fsWatchStop(watchId);
    };
  }, [root, ensureLoaded]);

  const toggle = useCallback(
    (path: string) => {
      const cur = nodesRef.current[path];
      const willExpand = !(cur?.expanded ?? false);
      setNodes((prev) => {
        const prevCur = prev[path];
        const expanded = !(prevCur?.expanded ?? false);
        return {
          ...prev,
          [path]: {
            ...(prevCur ?? {}),
            expanded,
            loading: expanded && !prevCur?.children ? true : (prevCur?.loading ?? false),
            error: undefined,
          },
        };
      });
      if (willExpand && !cur?.children) void ensureLoaded(path);
    },
    [ensureLoaded],
  );

  // VS Code-style "New File" / "New Folder" / "Collapse All" — operate on the
  // workspace root so the affordance is reachable without first selecting a
  // node. New-file/folder reuse the same inline-dialog flow the context menu
  // already uses; collapse-all walks the node cache and clears every
  // `expanded` flag except for the root (folding the root itself would leave
  // the tree visually empty, which is never what the user wanted).
  const newFileAtRoot = useCallback(() => {
    if (!root) return;
    setCreating({ parentPath: root, kind: 'file', value: '' });
  }, [root]);

  const newFolderAtRoot = useCallback(() => {
    if (!root) return;
    setCreating({ parentPath: root, kind: 'dir', value: '' });
  }, [root]);

  const collapseAll = useCallback(() => {
    if (!root) return;
    setNodes((prev) => {
      const next: Record<string, NodeState> = {};
      for (const [path, state] of Object.entries(prev)) {
        next[path] = { ...state, expanded: path === root };
      }
      return next;
    });
  }, [root]);

  const toggleSearch = useCallback(() => {
    setSearchOpen((open) => {
      const next = !open;
      if (next) {
        requestAnimationFrame(() => searchInputRef.current?.focus());
      } else {
        setSearchQuery('');
      }
      return next;
    });
  }, []);

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    setSearchQuery('');
  }, []);

  // ── Context menu handlers ────────────────────────────────────────────────

  const handleContextMenu = useCallback((entry: FsEntry, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ entry, x: e.clientX, y: e.clientY });
  }, []);

  // Right-click on the empty area of the tree opens a menu scoped to the
  // workspace root. TreeNode buttons stopPropagation on their own
  // contextmenu, so this only fires for whitespace.
  const handleRootContextMenu = useCallback((e: React.MouseEvent) => {
    if (!root) return;
    e.preventDefault();
    setContextMenu({
      entry: { name: basename(root), path: root, kind: 'dir', hidden: false },
      x: e.clientX,
      y: e.clientY,
      isRoot: true,
    });
  }, [root]);

  const closeContextMenu = useCallback(() => setContextMenu(null), []);

  const ctxOpenInTerminal = useCallback((path: string) => {
    addTab({
      id: `term-${Date.now()}`,
      title: basename(path) || 'shell',
      kind: 'terminal',
    });
    // cd into the target folder once the terminal is ready
    setTimeout(() => void pasteIntoActiveTerminal(`cd ${shellQuote(path)}\r`), 350);
  }, [addTab, pasteIntoActiveTerminal]);

  const ctxReveal = useCallback(async (path: string) => {
    if (!isTauri) return;
    try { await fsReveal(path); } catch { /* ignore */ }
  }, []);

  const ctxCopyPath = useCallback((path: string) => {
    copyText(path, 'Path');
  }, []);

  const ctxCopyRelativePath = useCallback((path: string) => {
    if (!root) return;
    const sep = pathSep(root);
    const rootWithSep = root.endsWith(sep) ? root : root + sep;
    const rel = path.startsWith(rootWithSep) ? path.slice(rootWithSep.length) : path;
    copyText(rel, 'Relative path');
  }, [root]);

  const ctxNewFile = useCallback((entry: FsEntry) => {
    const parentPath = entry.kind === 'dir' ? entry.path : parentDir(entry.path);
    setCreating({ parentPath, kind: 'file', value: '' });
  }, []);

  const ctxNewFolder = useCallback((entry: FsEntry) => {
    const parentPath = entry.kind === 'dir' ? entry.path : parentDir(entry.path);
    setCreating({ parentPath, kind: 'dir', value: '' });
  }, []);

  const ctxRename = useCallback((entry: FsEntry) => {
    setRenaming({ entry, value: entry.name });
  }, []);

  const ctxDelete = useCallback((entry: FsEntry) => {
    setDeleteTarget(entry);
  }, []);

  // ── Confirm/cancel for dialogs ───────────────────────────────────────────

  const confirmCreate = useCallback(async (name: string) => {
    if (!creating) return;
    const { parentPath, kind } = creating;
    const sep = pathSep(parentPath);
    const fullPath = `${parentPath}${sep}${name}`;
    try {
      if (kind === 'file') {
        await fsWriteFile(fullPath, '');
        openFile(fullPath);
      } else {
        await fsCreateDir(fullPath);
      }
    } catch (e) {
      console.error('[FileTree] create failed:', e);
    }
    setCreating(null);
  }, [creating, openFile]);

  const confirmRename = useCallback(async (newName: string) => {
    if (!renaming) return;
    try {
      await fsRename(renaming.entry.path, newName);
    } catch (e) {
      console.error('[FileTree] rename failed:', e);
    }
    setRenaming(null);
  }, [renaming]);

  const confirmDelete = useCallback(async () => {
    if (!deleteTarget) return;
    try {
      // The kind matters remotely: SFTP has separate rmdir/unlink calls, and
      // sending a directory to unlink just fails.
      await fsDelete(deleteTarget.path, deleteTarget.kind === 'dir');
    } catch (e) {
      console.error('[FileTree] delete failed:', e);
    }
    setDeleteTarget(null);
  }, [deleteTarget]);

  const query = searchQuery.trim().toLowerCase();

  return (
    <div className="flex h-full min-w-0 flex-col">
      {/* Header */}
      <div className="flex h-11 shrink-0 items-center gap-0.5 border-b border-border-hairline px-2.5">
        <span
          className="min-w-0 flex-1 truncate pr-1 font-display text-sm font-medium tracking-tight text-fg-base/90"
          title={root ?? ''}
        >
          {root ? basename(root) : '—'}
        </span>

        <HeaderIconButton
          onClick={() => {
            void fsPickFolder(root).then((dir) => {
              if (dir) setRoot(dir);
            });
          }}
          ariaLabel="Open folder"
          title="Open Folder…"
        >
          <FolderOpen size={12} strokeWidth={2.1} />
        </HeaderIconButton>
        <HeaderIconButton
          onClick={newFileAtRoot}
          disabled={!root}
          ariaLabel="New file"
          title="New File"
        >
          <FilePlus size={12} strokeWidth={2.1} />
        </HeaderIconButton>
        <HeaderIconButton
          onClick={newFolderAtRoot}
          disabled={!root}
          ariaLabel="New folder"
          title="New Folder"
        >
          <FolderPlus size={12} strokeWidth={2.1} />
        </HeaderIconButton>

        {/* Slim divider keeps the create-pair visually distinct from the
            navigation/utility cluster — same trick the topbar uses. */}
        <span aria-hidden className="mx-1 h-3.5 w-px bg-surface-2" />

        <HeaderIconButton
          onClick={toggleSearch}
          ariaLabel="Filter files"
          title="Filter visible files"
          pressed={searchOpen}
          active={searchOpen}
        >
          <Search size={12} strokeWidth={2.1} />
        </HeaderIconButton>
        <HeaderIconButton
          onClick={collapseAll}
          disabled={!root}
          ariaLabel="Collapse folders in file tree"
          title="Collapse Folders in File Tree"
        >
          <ChevronsDownUp size={12} strokeWidth={2.1} />
        </HeaderIconButton>
      </div>

      {/* Search bar */}
      <div
        className={cn(
          'grid shrink-0 overflow-hidden border-b border-border-hairline transition-[grid-template-rows,opacity] duration-200 ease-apple',
          searchOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
        )}
        aria-hidden={!searchOpen}
      >
        <div className="min-h-0">
          <div className="flex items-center gap-1.5 px-2.5 py-2">
            <div className="flex flex-1 items-center gap-1.5 rounded-md border border-edge-1 bg-scrim-1 px-2 py-1 focus-within:border-accent/40 focus-within:shadow-focus">
              <Search size={11} strokeWidth={2.1} className="shrink-0 text-fg-subtle" />
              <input
                ref={searchInputRef}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    closeSearch();
                  }
                }}
                placeholder="Filter files"
                className="selectable min-w-0 flex-1 bg-transparent font-display text-sm tracking-tight text-fg-base placeholder:text-fg-subtle focus:outline-none"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="flex h-4 w-4 items-center justify-center rounded-full text-fg-subtle transition-colors hover:bg-surface-3 hover:text-fg-base"
                  aria-label="Clear filter"
                >
                  <X size={9} strokeWidth={2.4} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Tree */}
      <div
        className="selectable flex-1 overflow-auto px-1.5 py-2"
        onContextMenu={handleRootContextMenu}
      >
        {rootError && <ErrorRow message={rootError} />}
        {/* Order matters: the browser build has no filesystem at all, so it
            wins over both "no folder" and whatever a stale persisted root
            would otherwise make the tree claim about itself. */}
        {!isTauri ? (
          <EmptyState
            icon={FolderOpen}
            title="File tree unavailable"
            body="The browser preview has no filesystem access. Run Arc as a desktop app to browse files."
            hint="pnpm tauri:dev"
          />
        ) : !root ? (
          <EmptyState
            icon={FolderOpen}
            title="No folder open"
            body="Open a folder to browse, search, and track its files."
            action={{
              label: 'Open folder',
              run: () => {
                void fsPickFolder(null).then((dir) => dir && setRoot(dir));
              },
            }}
          />
        ) : null}
        {isTauri && root && (
          <TreeChildren
            parentPath={root}
            depth={0}
            nodes={nodes}
            showHidden={showHidden}
            query={query}
            onClearQuery={() => setSearchQuery('')}
            onToggle={toggle}
            onPaste={pasteIntoActiveTerminal}
            onOpenFile={openFile}
            onContextMenu={handleContextMenu}
          />
        )}
      </div>

      {/* Context menu */}
      {contextMenu && (
        <ContextMenu
          entry={contextMenu.entry}
          x={contextMenu.x}
          y={contextMenu.y}
          root={root}
          isRoot={!!contextMenu.isRoot}
          onClose={closeContextMenu}
          onOpenInTerminal={() => { ctxOpenInTerminal(contextMenu.entry.path); }}
          onReveal={() => { void ctxReveal(contextMenu.entry.path); }}
          onNewFile={() => { ctxNewFile(contextMenu.entry); }}
          onNewFolder={() => { ctxNewFolder(contextMenu.entry); }}
          onCopyPath={() => { ctxCopyPath(contextMenu.entry.path); }}
          onCopyRelativePath={() => { ctxCopyRelativePath(contextMenu.entry.path); }}
          onRename={() => { ctxRename(contextMenu.entry); }}
          onDelete={() => { ctxDelete(contextMenu.entry); }}
          onOpenFile={() => { openFile(contextMenu.entry.path); }}
        />
      )}

      {/* New file / folder dialog */}
      {creating && (
        <InputDialog
          title={creating.kind === 'file' ? 'New File' : 'New Folder'}
          placeholder={creating.kind === 'file' ? 'filename.ts' : 'folder-name'}
          initialValue=""
          onConfirm={(v) => void confirmCreate(v)}
          onCancel={() => setCreating(null)}
        />
      )}

      {/* Rename dialog */}
      {renaming && (
        <InputDialog
          title={`Rename "${renaming.entry.name}"`}
          placeholder="new name"
          initialValue={renaming.value}
          onConfirm={(v) => void confirmRename(v)}
          onCancel={() => setRenaming(null)}
        />
      )}

      {/* Delete confirmation */}
      {deleteTarget && (
        <DeleteDialog
          entry={deleteTarget}
          onConfirm={() => void confirmDelete()}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
}

// ── ContextMenu ─────────────────────────────────────────────────────────────

function ContextMenu({
  entry,
  x,
  y,
  root,
  isRoot,
  onClose,
  onOpenInTerminal,
  onReveal,
  onNewFile,
  onNewFolder,
  onCopyPath,
  onCopyRelativePath,
  onRename,
  onDelete,
  onOpenFile,
}: {
  entry: FsEntry;
  x: number;
  y: number;
  root: string | null;
  isRoot: boolean;
  onClose: () => void;
  onOpenInTerminal: () => void;
  onReveal: () => void;
  onNewFile: () => void;
  onNewFolder: () => void;
  onCopyPath: () => void;
  onCopyRelativePath: () => void;
  onRename: () => void;
  onDelete: () => void;
  onOpenFile: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const menu = useMenuFocus(menuRef);

  // Shift menu so it stays within the viewport.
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

  // Close on outside click or Escape.
  useEffect(() => {
    const onMouse = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', onMouse, { capture: true });
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onMouse, { capture: true });
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const isDir = entry.kind === 'dir';

  const revealLabel =
    typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform)
      ? 'Reveal in Finder'
      : 'Reveal in Explorer';

  const item = (label: string, action: () => void, danger = false) => (
    <button
      key={label}
      role="menuitem"
      onClick={() => { action(); onClose(); }}
      className={cn(
        'flex w-full items-center rounded-md px-3 py-[5px] font-display text-sm tracking-tight transition-colors duration-100 focus-visible:bg-surface-2',
        danger
          ? 'text-status-err hover:bg-status-err/[0.12]'
          : 'text-fg-base/90 hover:bg-surface-2 hover:text-fg-base',
      )}
    >
      {label}
    </button>
  );

  const sep = <div role="separator" className="my-[3px] border-t border-edge-1" />;

  void root; // root is available for future use (e.g. relative path display)

  return createPortal(
    <div
      ref={menuRef}
      style={{ left: pos.x, top: pos.y }}
      className="fixed z-[9999] min-w-[196px] rounded-xl border border-edge-2 bg-bg-panel p-1.5 shadow-2xl shadow-black/70"
      role="menu"
      aria-label="File actions"
      {...menu}
    >
      {isDir ? (
        <>
          {item('Open in Terminal', onOpenInTerminal)}
          {item(revealLabel, onReveal)}
          {sep}
          {item('New File', onNewFile)}
          {item('New Folder', onNewFolder)}
          {sep}
          {item('Copy Path', onCopyPath)}
          {!isRoot && item('Copy Relative Path', onCopyRelativePath)}
          {!isRoot && (
            <>
              {sep}
              {item('Rename', onRename)}
              {item('Delete', onDelete, true)}
            </>
          )}
        </>
      ) : (
        <>
          {item('Open', onOpenFile)}
          {item(revealLabel, onReveal)}
          {sep}
          {item('New File', onNewFile)}
          {item('New Folder', onNewFolder)}
          {sep}
          {item('Copy Path', onCopyPath)}
          {item('Copy Relative Path', onCopyRelativePath)}
          {sep}
          {item('Rename', onRename)}
          {item('Delete', onDelete, true)}
        </>
      )}
    </div>,
    document.body,
  );
}

// ── InputDialog ──────────────────────────────────────────────────────────────

function InputDialog({
  title,
  placeholder,
  initialValue,
  onConfirm,
  onCancel,
}: {
  title: string;
  placeholder: string;
  initialValue: string;
  onConfirm: (value: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    const dot = initialValue.lastIndexOf('.');
    if (dot > 0) {
      el.setSelectionRange(0, dot);
    } else {
      el.select();
    }
  }, [initialValue]);

  const confirm = () => { if (value.trim()) onConfirm(value.trim()); };

  return createPortal(
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-scrim-2"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-80 rounded-xl border border-edge-2 bg-bg-panel p-4 shadow-2xl shadow-black/70"
      >
        <p className="mb-3 font-display text-base font-medium text-fg-base">{title}</p>
        <Input
          ref={inputRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); confirm(); }
            if (e.key === 'Escape') { e.preventDefault(); onCancel(); }
          }}
          placeholder={placeholder}
          aria-label={title}
          className="selectable w-full"
        />
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" onClick={confirm} disabled={!value.trim()}>
            Confirm
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// ── DeleteDialog ─────────────────────────────────────────────────────────────

function DeleteDialog({
  entry,
  onConfirm,
  onCancel,
}: {
  entry: FsEntry;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  useFocusTrap(dialogRef);
  // Start on Delete so Enter still confirms, as it did before focus moved in.
  useEffect(() => deleteRef.current?.focus(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
      // A focused button handles its own Enter; firing here too would run
      // Delete twice, or Delete on top of Cancel.
      if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) onConfirm();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onConfirm, onCancel]);

  return createPortal(
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-scrim-2"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="filetree-delete-title"
        className="w-80 rounded-xl border border-edge-2 bg-bg-panel p-4 shadow-2xl shadow-black/70"
      >
        <p id="filetree-delete-title" className="mb-1.5 font-display text-base font-medium text-fg-base">
          Delete &ldquo;{entry.name}&rdquo;?
        </p>
        <p className="mb-4 font-display text-xs leading-relaxed text-fg-muted">
          {entry.kind === 'dir'
            ? 'This will permanently delete the folder and all its contents.'
            : 'This file will be permanently deleted.'}
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <Button ref={deleteRef} variant="danger" size="sm" onClick={onConfirm}>
            Delete
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// ── Empty states ─────────────────────────────────────────────────────────────

/**
 * The Explorer's three nothing-to-show states. Each one names what is going
 * on and offers the way out, rather than the bare "empty folder" label that
 * used to sit here — an empty panel is the one screen with room to say what
 * to do next.
 */
function EmptyState({
  icon: Icon,
  title,
  body,
  action,
  hint,
}: {
  icon: typeof FolderOpen;
  title: string;
  body: string;
  action?: { label: string; run: () => void };
  /** A command to run, set in mono. Shown under the body. */
  hint?: string;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-5 py-10 text-center">
      <Icon size={20} strokeWidth={1.6} className="text-fg-subtle" aria-hidden />
      <div className="font-display text-xs font-medium text-fg-muted">{title}</div>
      <p className="m-0 max-w-[220px] font-display text-2xs leading-relaxed text-fg-subtle">
        {body}
      </p>
      {hint && (
        <code className="rounded bg-surface-1 px-1.5 py-0.5 font-mono text-2xs text-fg-subtle">
          {hint}
        </code>
      )}
      {action && (
        <button
          onClick={action.run}
          className="mt-1 rounded-md bg-surface-2 px-2.5 py-1 font-display text-2xs font-medium text-fg-base ring-1 ring-edge-2 transition-colors hover:bg-surface-3"
        >
          {action.label}
        </button>
      )}
    </div>
  );
}

// ── TreeChildren ─────────────────────────────────────────────────────────────

function TreeChildren({
  parentPath,
  depth,
  nodes,
  showHidden,
  query,
  onClearQuery,
  onToggle,
  onPaste,
  onOpenFile,
  onContextMenu,
}: {
  parentPath: string;
  depth: number;
  nodes: Record<string, NodeState>;
  showHidden: boolean;
  query: string;
  /** Only the depth-0 tree renders an empty state, so only it needs this. */
  onClearQuery?: () => void;
  onToggle: (path: string) => void;
  onPaste: (snippet: string) => void | Promise<void>;
  onOpenFile: (path: string) => string;
  onContextMenu: (entry: FsEntry, e: React.MouseEvent) => void;
}) {
  const state = nodes[parentPath];

  if (state?.loading && !state.children) {
    return <LoadingRow indent={depth} />;
  }
  if (state?.error) {
    return <ErrorRow message={state.error} indent={depth} />;
  }
  if (!state?.children) {
    if (state?.expanded) return <LoadingRow indent={depth} />;
    return null;
  }

  const visible = state.children.filter((e) => {
    if (!showHidden && e.hidden) return false;
    if (!query) return true;
    if (e.name.toLowerCase().includes(query)) return true;
    if (e.kind === 'dir' && hasDescendantMatch(e.path, nodes, query, showHidden)) {
      return true;
    }
    return false;
  });

  if (visible.length === 0) {
    if (depth !== 0) return null;
    return query ? (
      <EmptyState
        icon={Search}
        title="No files match"
        body={`Nothing in this folder matches "${query}".`}
        action={onClearQuery ? { label: 'Clear filter', run: onClearQuery } : undefined}
      />
    ) : (
      <EmptyState
        icon={FolderPlus}
        title="This folder is empty"
        body="Create a file to get started, or open a different folder."
      />
    );
  }

  return (
    <ul role="group">
      {visible.map((entry) => (
        <TreeNode
          key={entry.path}
          entry={entry}
          depth={depth}
          nodes={nodes}
          showHidden={showHidden}
          query={query}
          onToggle={onToggle}
          onPaste={onPaste}
          onOpenFile={onOpenFile}
          onContextMenu={onContextMenu}
        />
      ))}
    </ul>
  );
}

// ── hasDescendantMatch ────────────────────────────────────────────────────────

function hasDescendantMatch(
  path: string,
  nodes: Record<string, NodeState>,
  query: string,
  showHidden: boolean,
): boolean {
  const state = nodes[path];
  if (!state?.children) return false;
  for (const child of state.children) {
    if (!showHidden && child.hidden) continue;
    if (child.name.toLowerCase().includes(query)) return true;
    if (child.kind === 'dir' && hasDescendantMatch(child.path, nodes, query, showHidden)) {
      return true;
    }
  }
  return false;
}

// ── Git decorations ───────────────────────────────────────────────────────────

/** Tailwind text-color class for a file's git status. Conflicts are always
 *  red; otherwise we key off the porcelain status letter. */
function gitDecoColor(d: GitDecoration): string {
  if (d.kind === 'conflict') return 'text-status-err';
  switch (d.status) {
    case 'A':
      return 'text-status-ok';
    case 'D':
      return 'text-status-err';
    case 'R':
    case 'C':
      return 'text-accent';
    case '?':
      return 'text-status-ok/70';
    case 'M':
    default:
      return 'text-status-warn';
  }
}

/** Human label for the status tooltip. */
function gitDecoLabel(d: GitDecoration): string {
  if (d.kind === 'conflict') return 'conflicted';
  switch (d.status) {
    case 'A':
      return 'added';
    case 'D':
      return 'deleted';
    case 'R':
      return 'renamed';
    case 'C':
      return 'copied';
    case '?':
      return 'untracked';
    case 'M':
      return 'modified';
    default:
      return d.kind;
  }
}

// ── TreeNode ──────────────────────────────────────────────────────────────────

function TreeNode({
  entry,
  depth,
  nodes,
  showHidden,
  query,
  onToggle,
  onPaste,
  onOpenFile,
  onContextMenu,
}: {
  entry: FsEntry;
  depth: number;
  nodes: Record<string, NodeState>;
  showHidden: boolean;
  query: string;
  onToggle: (path: string) => void;
  onPaste: (snippet: string) => void | Promise<void>;
  onOpenFile: (path: string) => string;
  onContextMenu: (entry: FsEntry, e: React.MouseEvent) => void;
}) {
  const isDir = entry.kind === 'dir';
  const state = nodes[entry.path];
  const expanded = !!state?.expanded;

  // Git decorations (Tier 1.3): a status letter on changed files, a tinted name
  // on both files and folders holding changes, a dot on collapsed folders that
  // hide them, and a dimmed row for anything `.gitignore` matches. All keyed by
  // normalized absolute path.
  const pathKey = normPathKey(entry.path);
  const decoration = useGit((s) => (isDir ? undefined : s.statusByPath.get(pathKey)));
  const dirDeco = useGit((s) => (isDir ? s.dirtyDirs.get(pathKey) : undefined));
  const ignored = useGit((s) => isIgnoredPath(pathKey, s.ignoredPaths));
  const rollup = decoration ?? dirDeco;
  const decoColor = rollup ? gitDecoColor(rollup) : '';

  const { Icon, color } = isDir
    ? folderIcon(entry.name, expanded)
    : fileIcon(entry.name);

  const indent = depth * 14;

  const handleClick = (e: React.MouseEvent) => {
    if (isDir) {
      onToggle(entry.path);
      return;
    }
    if (e.altKey) {
      void onPaste(shellQuote(entry.path) + ' ');
      return;
    }
    onOpenFile(entry.path);
  };

  const handleDoubleClick = () => {
    if (isDir) {
      void onPaste(`cd ${shellQuote(entry.path)}\r`);
    }
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    onContextMenu(entry, e);
  };

  const tooltip =
    (isDir
      ? `${entry.path} · click to expand · double-click to cd`
      : `${entry.path} · click to open · ${ALT_PREFIX}click to paste path`) +
    (ignored ? ' · git-ignored' : '');

  return (
    <li>
      <button
        onClick={handleClick}
        onDoubleClick={handleDoubleClick}
        onContextMenu={handleContextMenu}
        // Drag a path out of the tree — the Claude Code composer turns it
        // into an @-mention; anything that takes text gets the plain path.
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData('arc/path', entry.path);
          e.dataTransfer.setData('text/plain', entry.path);
          e.dataTransfer.effectAllowed = 'copy';
        }}
        className={cn(
          'group relative flex h-7 w-full items-center gap-1.5 rounded-md pr-2 font-display text-sm transition-colors duration-100',
          'hover:bg-surface-1',
          // Ignored rows stay clickable — just recede, the way VS Code greys
          // out `node_modules` and build output.
          ignored ? 'opacity-40' : entry.hidden && 'opacity-65',
        )}
        style={{ paddingLeft: indent + 6 }}
        aria-expanded={isDir ? expanded : undefined}
        title={tooltip}
      >
        {/* Indent guides */}
        {Array.from({ length: depth }).map((_, i) => (
          <span
            key={i}
            aria-hidden
            className="pointer-events-none absolute top-0 h-full w-px bg-surface-1"
            style={{ left: i * 14 + 11 }}
          />
        ))}

        {/* Chevron */}
        <span className="flex h-3 w-3 shrink-0 items-center justify-center text-fg-subtle">
          {isDir && (
            <ChevronRight
              size={10}
              strokeWidth={2.5}
              className={cn(
                'transition-transform duration-150 ease-apple',
                expanded && 'rotate-90',
              )}
            />
          )}
        </span>

        <Icon
          size={13}
          strokeWidth={1.7}
          style={{ color }}
          className="shrink-0"
        />
        <span
          className={cn(
            'truncate',
            isDir && 'font-medium',
            decoColor || (isDir ? 'text-fg-base/90' : 'text-fg-base/85'),
          )}
        >
          {entry.name}
        </span>

        {entry.kind === 'symlink' && (
          <span
            className="ml-auto font-mono text-2xs"
            style={{ color: MOCHA.overlay1 }}
          >
            ↪
          </span>
        )}

        {/* Git status: a letter for changed files, a dot for collapsed dirty
            folders. `ml-auto` pushes it to the right edge of the row. */}
        {decoration && (
          <span
            className={cn(
              'ml-auto pr-1 font-mono text-2xs font-semibold leading-none',
              decoColor,
            )}
            title={`git: ${gitDecoLabel(decoration)}`}
          >
            {decoration.status}
          </span>
        )}
        {dirDeco && !expanded && (
          <span
            className={cn(
              'ml-auto mr-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-current opacity-80',
              decoColor,
            )}
            title={`contains changes: ${gitDecoLabel(dirDeco)}`}
            aria-hidden
          />
        )}
      </button>

      {isDir && expanded && (
        <TreeChildren
          parentPath={entry.path}
          depth={depth + 1}
          nodes={nodes}
          showHidden={showHidden}
          query={query}
          onToggle={onToggle}
          onPaste={onPaste}
          onOpenFile={onOpenFile}
          onContextMenu={onContextMenu}
        />
      )}
    </li>
  );
}

// ── Header controls ───────────────────────────────────────────────────────────

/**
 * Square icon button used by the FileTree header toolbar. Sizes, hover, and
 * disabled states are unified here so adding new affordances doesn't drift
 * from the existing ones visually.
 */
function HeaderIconButton({
  onClick,
  disabled,
  ariaLabel,
  title,
  pressed,
  active,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  ariaLabel: string;
  title: string;
  pressed?: boolean;
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-pressed={pressed}
      title={title}
      className={cn(
        'flex h-6 w-6 items-center justify-center rounded-md transition-colors duration-150',
        'hover:bg-surface-2 hover:text-fg-base',
        'disabled:opacity-40 disabled:hover:bg-transparent',
        active ? 'bg-surface-2 text-fg-base' : 'text-fg-muted',
      )}
    >
      {children}
    </button>
  );
}

// ── Utility rows ──────────────────────────────────────────────────────────────

function LoadingRow({ indent = 0 }: { indent?: number }) {
  return (
    <div
      className="flex items-center gap-2 py-1.5 pr-3 font-display text-xs text-fg-subtle"
      style={{ paddingLeft: indent * 14 + 14 }}
    >
      <span className="h-1 w-1 animate-pulse-soft rounded-full bg-accent" />
      <span className="h-1 w-1 animate-pulse-soft rounded-full bg-accent" style={{ animationDelay: '0.2s' }} />
      <span className="h-1 w-1 animate-pulse-soft rounded-full bg-accent" style={{ animationDelay: '0.4s' }} />
    </div>
  );
}

function ErrorRow({ message, indent = 0 }: { message: string; indent?: number }) {
  return (
    <div
      className="flex items-start gap-1.5 py-1.5 pr-2 font-display text-2xs leading-relaxed text-status-err"
      style={{ paddingLeft: indent * 14 + 8 }}
    >
      <AlertCircle size={11} strokeWidth={2} className="mt-0.5 shrink-0" />
      <span className="truncate" title={message}>
        {message}
      </span>
    </div>
  );
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function basename(p: string): string {
  const cleaned = p.replace(/[\\/]+$/, '');
  const idx = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'));
  return idx >= 0 ? cleaned.slice(idx + 1) : cleaned;
}

function shellQuote(p: string): string {
  if (/^[\w./\\:+-]+$/.test(p)) return p;
  return `"${p.replace(/(["\\])/g, '\\$1')}"`;
}
