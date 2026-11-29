import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { EditorView } from '@codemirror/view';
import { getTerminal } from '../lib/terminalRegistry';
import { useMenuFocus } from '../lib/focus';
import { IS_MAC } from '../state/shortcuts';
import { cn } from '../lib/cn';

/**
 * Right-click across the app. Arc's own menus (file tree, rail, tabs, git)
 * handle their right-clicks and call preventDefault; everything else used to
 * fall through to the browser's menu (Back, Refresh, Print, Inspect). Now:
 *
 *  - a text field, the code editor or a terminal gets Arc's Cut / Copy /
 *    Paste / Select all menu;
 *  - other text the user has selected gets Copy;
 *  - anything else gets no menu at all.
 *
 * Dev builds keep the browser menu on Shift + right-click, for Inspect.
 */

type Target =
  | { kind: 'field'; el: HTMLInputElement | HTMLTextAreaElement }
  | { kind: 'editable'; el: HTMLElement }
  | { kind: 'editor'; view: EditorView }
  | { kind: 'terminal'; sessionKey: string }
  | { kind: 'selection'; text: string };

interface Item {
  label: string;
  keys: string;
  enabled: boolean;
  run: () => void | Promise<void>;
}

const mod = IS_MAC ? '⌘' : 'Ctrl+';

const TEXT_INPUT =
  'textarea, input:not([type]), input[type="text"], input[type="search"], input[type="url"], input[type="email"], input[type="tel"], input[type="number"], input[type="password"]';

/** What the right-click landed on, if it's somewhere text can be edited or copied. */
export function textTargetAt(el: Element | null): Target | null {
  if (!el) return null;
  const field = el.closest<HTMLInputElement | HTMLTextAreaElement>(TEXT_INPUT);
  if (field) return { kind: 'field', el: field };
  const cm = el.closest<HTMLElement>('.cm-editor');
  if (cm) {
    const view = EditorView.findFromDOM(cm);
    if (view) return { kind: 'editor', view };
  }
  const term = el.closest<HTMLElement>('[data-session]');
  if (term && el.closest('.xterm') && getTerminal(term.dataset.session!)) {
    return { kind: 'terminal', sessionKey: term.dataset.session! };
  }
  const editable = el.closest<HTMLElement>('[contenteditable=""], [contenteditable="true"]');
  if (editable) return { kind: 'editable', el: editable };
  const text = window.getSelection()?.toString() ?? '';
  if (text.trim()) return { kind: 'selection', text };
  return null;
}

const readClipboard = () => navigator.clipboard.readText().catch(() => '');
const writeClipboard = (text: string) => navigator.clipboard.writeText(text).catch(() => {});

function itemsFor(t: Target): Item[] {
  switch (t.kind) {
    case 'field': {
      const el = t.el;
      const selected = el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0);
      const writable = !el.readOnly && !el.disabled;
      // A password's text never leaves the field through this menu.
      const secret = el instanceof HTMLInputElement && el.type === 'password';
      // insertText goes through the browser's own editing path, so React sees
      // a normal input event and undo keeps working.
      const insert = (text: string) => {
        el.focus();
        document.execCommand('insertText', false, text);
      };
      return [
        {
          label: 'Cut',
          keys: `${mod}X`,
          enabled: writable && !secret && !!selected,
          run: async () => {
            await writeClipboard(selected);
            insert('');
          },
        },
        { label: 'Copy', keys: `${mod}C`, enabled: !secret && !!selected, run: () => writeClipboard(selected) },
        { label: 'Paste', keys: `${mod}V`, enabled: writable, run: async () => insert(await readClipboard()) },
        {
          label: 'Select all',
          keys: `${mod}A`,
          enabled: el.value.length > 0,
          run: () => {
            el.focus();
            el.select();
          },
        },
      ];
    }
    case 'editor': {
      const v = t.view;
      const sel = v.state.selection.main;
      const selected = v.state.sliceDoc(sel.from, sel.to);
      const writable = !v.state.readOnly;
      const replace = (text: string) => {
        const r = v.state.selection.main;
        v.dispatch({
          changes: { from: r.from, to: r.to, insert: text },
          selection: { anchor: r.from + text.length },
          userEvent: text ? 'input.paste' : 'delete.cut',
        });
        v.focus();
      };
      return [
        {
          label: 'Cut',
          keys: `${mod}X`,
          enabled: writable && !sel.empty,
          run: async () => {
            await writeClipboard(selected);
            replace('');
          },
        },
        { label: 'Copy', keys: `${mod}C`, enabled: !sel.empty, run: () => writeClipboard(selected) },
        { label: 'Paste', keys: `${mod}V`, enabled: writable, run: async () => replace(await readClipboard()) },
        {
          label: 'Select all',
          keys: `${mod}A`,
          enabled: v.state.doc.length > 0,
          run: () => {
            v.dispatch({ selection: { anchor: 0, head: v.state.doc.length } });
            v.focus();
          },
        },
      ];
    }
    case 'terminal': {
      const term = getTerminal(t.sessionKey)!;
      const selected = term.selection();
      // A shell has no cut: what's on screen is output, not an editable value.
      return [
        { label: 'Copy', keys: `${mod}C`, enabled: !!selected, run: () => writeClipboard(selected) },
        {
          label: 'Paste',
          keys: `${mod}V`,
          enabled: true,
          run: async () => {
            const text = await readClipboard();
            if (text) term.paste(text);
            term.focus();
          },
        },
      ];
    }
    case 'editable': {
      const selected = window.getSelection()?.toString() ?? '';
      const exec = (cmd: string, value?: string) => {
        t.el.focus();
        document.execCommand(cmd, false, value);
      };
      return [
        {
          label: 'Cut',
          keys: `${mod}X`,
          enabled: !!selected,
          run: async () => {
            await writeClipboard(selected);
            exec('delete');
          },
        },
        { label: 'Copy', keys: `${mod}C`, enabled: !!selected, run: () => writeClipboard(selected) },
        { label: 'Paste', keys: `${mod}V`, enabled: true, run: async () => exec('insertText', await readClipboard()) },
        { label: 'Select all', keys: `${mod}A`, enabled: true, run: () => exec('selectAll') },
      ];
    }
    case 'selection':
      return [{ label: 'Copy', keys: `${mod}C`, enabled: true, run: () => writeClipboard(t.text) }];
  }
}

export function TextContextMenu() {
  const [menu, setMenu] = useState<{ x: number; y: number; items: Item[] } | null>(null);

  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      // One of Arc's own menus already took this right-click.
      if (e.defaultPrevented) return;
      if (import.meta.env.DEV && e.shiftKey) return;
      e.preventDefault();
      const target = textTargetAt(e.target as Element | null);
      setMenu(target ? { x: e.clientX, y: e.clientY, items: itemsFor(target) } : null);
    };
    // Bubble phase on window: React's own onContextMenu handlers (on the root)
    // have already run, so a menu they opened is visible as defaultPrevented.
    window.addEventListener('contextmenu', onContextMenu);
    return () => window.removeEventListener('contextmenu', onContextMenu);
  }, []);

  if (!menu) return null;
  return <MenuView {...menu} onClose={() => setMenu(null)} />;
}

function MenuView({ x, y, items, onClose }: { x: number; y: number; items: Item[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const keys = useMenuFocus(ref);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setPos({
      x: Math.max(4, Math.min(x, window.innerWidth - width - 8)),
      y: Math.max(4, Math.min(y, window.innerHeight - height - 8)),
    });
  }, [x, y]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onScroll = () => onClose();
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey);
    window.addEventListener('blur', onClose);
    window.addEventListener('resize', onClose);
    document.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onClose);
      window.removeEventListener('resize', onClose);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label="Edit"
      {...keys}
      style={{ left: pos.x, top: pos.y }}
      // Keep the field's selection: a mousedown here would otherwise blur it.
      onMouseDown={(e) => e.preventDefault()}
      className="fixed z-[9999] min-w-[184px] rounded-xl border border-edge-2 bg-bg-panel p-1.5 shadow-sheet animate-view-in motion-reduce:animate-none"
    >
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          disabled={!item.enabled}
          onClick={() => {
            onClose();
            void item.run();
          }}
          className={cn(
            'flex w-full items-center justify-between gap-6 rounded-md px-3 py-[5px] text-left font-display text-sm transition-colors',
            item.enabled ? 'text-fg-base hover:bg-surface-2' : 'cursor-default text-fg-subtle',
          )}
        >
          <span>{item.label}</span>
          <span className="text-xs text-fg-muted">{item.keys}</span>
        </button>
      ))}
    </div>,
    document.body,
  );
}
