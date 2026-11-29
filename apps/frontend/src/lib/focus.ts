import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';

// Keyboard plumbing shared by Arc's dialogs, palettes and menus: keep Tab
// inside a modal, hand focus back to where it came from on close, and walk a
// role="menu" with the arrow keys.

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

const FIELD =
  'input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled])';

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    // tabindex=-1 rows (palette options, roving tabs) aren't Tab stops.
    (el) =>
      el.getAttribute('tabindex') !== '-1' &&
      (el.offsetParent !== null || el === document.activeElement),
  );
}

/** Remember what had focus when this mounted and give it back on unmount —
 *  unless whatever closed us already moved focus somewhere on purpose. */
export function useReturnFocus(active = true) {
  // Captured during the render that opens us, before any child `autoFocus`
  // (which fires in the commit) has moved focus inside.
  const prev = useRef<HTMLElement | null>(null);
  const was = useRef(false);
  if (active && !was.current) prev.current = document.activeElement as HTMLElement | null;
  was.current = active;
  // A passive cleanup runs after our nodes have left the DOM, so focus that
  // was inside has already fallen back to <body>.
  useEffect(() => {
    if (!active) return;
    return () => {
      const target = prev.current;
      const now = document.activeElement;
      // Focus fell to <body> (our node left the DOM) → restore. Anything
      // else means the action that closed us chose a new home for focus.
      if (target?.isConnected && (!now || now === document.body)) {
        target.focus({ preventScroll: true });
      }
    };
  }, [active]);
}

/** Modal focus: Tab / Shift+Tab cycle inside `ref`, focus starts inside it
 *  (unless the component already placed it), and returns on close. */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, active = true) {
  useReturnFocus(active);
  useEffect(() => {
    const root = ref.current;
    if (!active || !root) return;
    // Let the component's own autofocus (a setTimeout 0 in some) go first.
    const t = setTimeout(() => {
      if (!root.contains(document.activeElement)) {
        // An element can claim first focus with data-autofocus; otherwise a
        // dialog starts on its first field, then on its first control.
        const start =
          root.querySelector<HTMLElement>('[data-autofocus]') ??
          root.querySelector<HTMLElement>(FIELD) ??
          focusables(root)[0] ??
          root;
        start.focus({ preventScroll: true });
      }
    }, 0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const cur = document.activeElement as HTMLElement | null;
      if (cur && cur !== document.body && !root.contains(cur)) {
        // Focus is in another layer stacked over us (a confirm on top of a
        // popover, a Select's portaled list) — that layer owns Tab.
        return;
      }
      const items = focusables(root);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const inside = !!cur && root.contains(cur);
      if (e.shiftKey && (!inside || cur === first)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || cur === last)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      clearTimeout(t);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [ref, active]);
}

const MENU_ITEM = '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]';

/** Arrow keys / Home / End over the menu's items. Wire to the role="menu"
 *  element's onKeyDown. */
export function menuKeyDown(e: ReactKeyboardEvent<HTMLElement>) {
  // A nested (portaled) submenu handled it already — React bubbles portal
  // events up the component tree, not the DOM one.
  if (e.defaultPrevented || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
  // Home/End inside a field in the menu (a rename box) move the caret.
  const inField = (e.target as HTMLElement).matches?.('input, textarea, [contenteditable="true"]');
  if (inField && (e.key === 'Home' || e.key === 'End')) return;
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(MENU_ITEM)).filter(
    (el) => !el.hasAttribute('disabled') && el.getAttribute('aria-disabled') !== 'true',
  );
  if (items.length === 0) return;
  e.preventDefault();
  const i = items.indexOf(document.activeElement as HTMLElement);
  const next =
    e.key === 'Home'
      ? 0
      : e.key === 'End'
        ? items.length - 1
        : e.key === 'ArrowDown'
          ? (i + 1) % items.length
          : (i - 1 + items.length) % items.length;
  items[next]?.focus();
}

/** A menu that takes focus on open (first item), walks with the arrows and
 *  returns focus to the trigger when it closes. Spread the result onto the
 *  role="menu" element. */
export function useMenuFocus(ref: RefObject<HTMLElement>, active = true) {
  useReturnFocus(active);
  useEffect(() => {
    if (!active) return;
    const root = ref.current;
    if (!root || root.contains(document.activeElement)) return;
    const first = root.querySelector<HTMLElement>(MENU_ITEM);
    (first ?? root).focus({ preventScroll: true });
  }, [ref, active]);
  return { onKeyDown: menuKeyDown };
}

/** Roving arrows for a role="tablist": Left/Right (or Up/Down when
 *  `vertical`), Home, End move focus between the tabs. Activation stays on
 *  Enter/Space (the tabs are buttons), so moving never switches the view. */
export function tablistKeyDown(e: ReactKeyboardEvent<HTMLElement>, vertical = false) {
  const prevKey = vertical ? 'ArrowUp' : 'ArrowLeft';
  const nextKey = vertical ? 'ArrowDown' : 'ArrowRight';
  if (e.defaultPrevented || ![prevKey, nextKey, 'Home', 'End'].includes(e.key)) return;
  // Skips disabled tabs and ones folded away (a collapsed tab group).
  const tabs = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')).filter(
    (el) => !el.hasAttribute('disabled') && !el.closest('[aria-hidden="true"]'),
  );
  const i = tabs.indexOf(document.activeElement as HTMLElement);
  if (tabs.length === 0 || i === -1) return;
  e.preventDefault();
  const next =
    e.key === 'Home'
      ? 0
      : e.key === 'End'
        ? tabs.length - 1
        : e.key === nextKey
          ? (i + 1) % tabs.length
          : (i - 1 + tabs.length) % tabs.length;
  tabs[next]?.focus();
}

/**
 * Arrow-key movement for a `role="menu"` (or listbox/tablist) container: Up/Down
 * (and Left/Right for horizontal strips) step between the items, Home/End jump
 * to the ends. Put it on the container's `onKeyDown`.
 */
export function rovingKeyDown(
  e: ReactKeyboardEvent<HTMLElement>,
  itemSelector = '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]',
  orientation: 'vertical' | 'horizontal' = 'vertical',
) {
  const prev = orientation === 'vertical' ? 'ArrowUp' : 'ArrowLeft';
  const next = orientation === 'vertical' ? 'ArrowDown' : 'ArrowRight';
  if (![prev, next, 'Home', 'End'].includes(e.key)) return;
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(itemSelector)).filter(
    (el) => !el.hasAttribute('disabled') && el.getAttribute('aria-disabled') !== 'true',
  );
  if (!items.length) return;
  e.preventDefault();
  const i = items.indexOf(document.activeElement as HTMLElement);
  const to =
    e.key === 'Home'
      ? 0
      : e.key === 'End'
        ? items.length - 1
        : e.key === next
          ? (i + 1) % items.length
          : (i - 1 + items.length) % items.length;
  const target = items[to]!;
  target.focus();
  // A tab strip follows focus: moving onto a tab selects it.
  if (target.getAttribute('role') === 'tab') target.click();
}

/** A modal dialog in one call: returns the ref for its root, traps Tab,
 *  starts focus inside, returns focus on close, and runs `onEscape` on
 *  Escape without letting it also close whatever sits underneath. */
export function useDialogFocus<T extends HTMLElement>(onEscape: () => void): RefObject<T> {
  const ref = useRef<T>(null);
  const escape = useRef(onEscape);
  escape.current = onEscape;
  useFocusTrap(ref);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      escape.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  return ref;
}
