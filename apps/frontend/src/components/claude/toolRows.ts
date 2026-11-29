import { diffStat, toolRowSummary, type ClaudeChatItem } from '../../state/claudeCode';

/** Pure helpers behind the transcript's tool rows, kept out of the components
 *  so they can be tested without rendering. */

type ToolItem = Extract<ClaudeChatItem, { kind: 'tool' }>;

/** `path` relative to `root` when it's inside it, else as given. */
export function relativeTo(root: string, path: string): string {
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
  const r = norm(root);
  const p = norm(path);
  return p.toLowerCase().startsWith(`${r.toLowerCase()}/`) ? p.slice(r.length + 1) : path;
}

/** Last path segment, on either separator — paths come from the CLI, which
 *  reports them in the host OS's form. */
export function basename(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

/** Claude Code's tool names, as a past-tense verb. ACP agents name their calls
 *  in their own words ("write", "echo done"), which show as given. */
const VERBS: Record<string, string> = {
  Read: 'Read',
  Edit: 'Edited',
  MultiEdit: 'Edited',
  Write: 'Wrote',
  NotebookEdit: 'Edited',
  Bash: 'Ran',
  BashOutput: 'Checked',
  KillShell: 'Stopped',
  Grep: 'Searched for',
  Glob: 'Looked for',
  LS: 'Listed',
  WebFetch: 'Fetched',
  WebSearch: 'Searched the web for',
  TodoWrite: 'Updated the to-do list',
  Task: 'Asked a helper agent to',
};

/** One tool call as a sentence: a plain verb, then the path, command or query
 *  it acted on (shown in mono by the caller). */
export function toolLine(name: string, input: unknown, root?: string | null): { verb: string; detail: string } {
  const raw = name === 'TodoWrite' ? '' : toolRowSummary(name, input);
  const detail = root && raw ? relativeTo(root, raw) : raw;
  const verb = VERBS[name] ?? (name ? name[0]!.toUpperCase() + name.slice(1) : 'Used a tool');
  return { verb, detail };
}

/** Kinds of call worth folding together when several run back to back. */
const GROUPS: Record<string, [one: string, many: string]> = {
  Read: ['Read', 'files'],
  Edit: ['Edited', 'files'],
  MultiEdit: ['Edited', 'files'],
  Write: ['Edited', 'files'],
  Bash: ['Ran', 'commands'],
  Grep: ['Ran', 'searches'],
  Glob: ['Ran', 'searches'],
  LS: ['Listed', 'folders'],
};

export type TranscriptEntry =
  | { kind: 'item'; item: ClaudeChatItem; key: number }
  | { kind: 'group'; label: string; items: ToolItem[]; add: number; del: number; key: number };

/**
 * The transcript with runs of the same kind of tool call folded into one row
 * ("Read 3 files"). A failed call is never folded: it's the one worth seeing.
 * Keys are the index of each entry's first item, so a group that grows as a
 * turn streams keeps its open/closed state.
 */
export function groupTools(chat: readonly ClaudeChatItem[]): TranscriptEntry[] {
  const out: TranscriptEntry[] = [];
  let i = 0;
  while (i < chat.length) {
    const item = chat[i]!;
    const kind = item.kind === 'tool' && !item.isError ? GROUPS[item.name] : undefined;
    let j = i + 1;
    if (kind) {
      while (j < chat.length) {
        const next = chat[j]!;
        if (next.kind !== 'tool' || next.isError || GROUPS[next.name]?.join() !== kind.join()) break;
        j++;
      }
    }
    if (kind && j - i > 1) {
      const items = chat.slice(i, j) as ToolItem[];
      let add = 0;
      let del = 0;
      for (const t of items) {
        const s = diffStat(t.name, t.input);
        if (s) {
          add += s.add;
          del += s.del;
        }
      }
      out.push({ kind: 'group', label: `${kind[0]} ${items.length} ${kind[1]}`, items, add, del, key: i });
    } else {
      out.push({ kind: 'item', item, key: i });
      j = i + 1;
    }
    i = j;
  }
  return out;
}

/** A full Claude model id as people say it: `claude-opus-5-5` is "Opus 5.5".
 *  Anything else (another provider's id, an odd alias) shows as given. */
export function modelLabel(id: string): string {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(\[1m\])?$/i.exec(id.trim());
  if (!m) return id;
  const family = m[1]!.charAt(0).toUpperCase() + m[1]!.slice(1).toLowerCase();
  return `${family} ${m[2]}${m[3] ? `.${m[3]}` : ''}${m[4] ? ' (1M context)' : ''}`;
}

/** The plain sentence for an agent's failed turn, where the shared
 *  `friendlyError` rules would misread it (they are written for GitHub and
 *  network calls). Undefined means the shared wording is fine. */
export function agentErrorMessage(message: string): string | undefined {
  if (/usage limit|rate.?limit|\b429\b|overloaded|\b529\b/i.test(message))
    return 'The agent is busy or out of usage for now. Wait a few minutes, then try again.';
  if (/\b401\b|not logged in|please (?:run \/)?login|invalid api key|authentication_error/i.test(message))
    return 'The agent isn’t signed in. Sign in to it in a terminal, then try again.';
  return undefined;
}
