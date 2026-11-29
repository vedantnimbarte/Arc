import { slashMatches } from '../../lib/slashCommands';

/**
 * The slash commands matching a composer's text while it is still just
 * `/name`, shown above the input. Picking one fills in `/name ` for the
 * argument; Tab does the same for the highlighted match (`completeSlash`).
 *
 * The composer keeps focus and drives the list: `active` is the highlighted
 * row (Up/Down move it), and `id` names the listbox so the textarea can point
 * `aria-activedescendant` at `slashOptionId(id, active)`.
 */
export function SlashHints({
  text,
  onPick,
  id,
  active = 0,
  className = '',
}: {
  text: string;
  onPick: (text: string) => void;
  id?: string;
  active?: number;
  className?: string;
}) {
  const matches = slashMatches(text);
  if (matches.length === 0) return null;
  const sel = active % matches.length;
  return (
    <ul
      id={id}
      role="listbox"
      aria-label="Commands"
      className={`absolute bottom-full left-0 right-0 z-10 mb-1.5 overflow-hidden rounded-squircle bg-bg-panel py-1 shadow-sheet ring-1 ring-edge-2 animate-popover-in motion-reduce:animate-none ${className}`}
    >
      {matches.map((c, i) => (
        <li key={c.name} id={id && slashOptionId(id, i)} role="option" aria-selected={i === sel}>
          <button
            type="button"
            // Keep focus in the composer; the keyboard reaches rows through it.
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(`/${c.name} `)}
            className={`flex w-full flex-col px-3 py-1.5 text-left ${i === sel ? 'bg-surface-2' : 'hover:bg-surface-2'}`}
          >
            <span className="font-mono text-xs text-fg-base">
              /{c.name} <span className="text-fg-muted">{c.arg}</span>
            </span>
            <span className="font-display text-2xs text-fg-muted">{c.hint}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export const slashOptionId = (listId: string, i: number) => `${listId}-${i}`;

/** Tab in a composer: complete the highlighted (default first) matching
 *  command, if any. Returns the completed text, or null when Tab should
 *  behave normally. */
export function completeSlash(text: string, active = 0): string | null {
  const matches = slashMatches(text);
  const pick = matches.length ? matches[active % matches.length] : undefined;
  return pick ? `/${pick.name} ` : null;
}

/** Up/Down over the slash list: the next highlighted index, or null when the
 *  list isn't showing and the key should move the caret as usual. */
export function stepSlash(text: string, active: number, key: string): number | null {
  const n = slashMatches(text).length;
  if (!n || (key !== 'ArrowDown' && key !== 'ArrowUp')) return null;
  return (active % n + (key === 'ArrowDown' ? 1 : n - 1)) % n;
}

/** ARIA for a composer textarea that drives the slash list. */
export function slashAria(text: string, listId: string, active: number) {
  const n = slashMatches(text).length;
  return {
    'aria-autocomplete': 'list' as const,
    'aria-controls': n ? listId : undefined,
    'aria-activedescendant': n ? slashOptionId(listId, active % n) : undefined,
  };
}
