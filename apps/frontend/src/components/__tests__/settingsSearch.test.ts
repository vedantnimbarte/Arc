import { describe, expect, it } from 'vitest';
import source from '../SettingsPage.tsx?raw';
import { SEARCH_INDEX, searchSettings } from '../SettingsPage';

// Settings search is a hand-kept index. This keeps it honest: every
// `<Group title="…">` on a settings page must be findable, so adding a group
// without an index entry fails here instead of quietly going missing.
const groupTitles = [...source.matchAll(/<Group\b[^>]*?\btitle="([^"]+)"/gs)].map((m) => m[1]!);

describe('settings search index', () => {
  it('finds every settings group', () => {
    expect(groupTitles.length).toBeGreaterThan(10);
    const indexed = new Set(SEARCH_INDEX.map((e) => e.group).filter(Boolean));
    expect(groupTitles.filter((t) => !indexed.has(t))).toEqual([]);
  });

  it('points only at groups that still exist', () => {
    const titles = new Set(groupTitles);
    const stale = SEARCH_INDEX.filter((e) => e.group && !titles.has(e.group)).map((e) => e.group);
    expect(stale).toEqual([]);
  });

  it('matches on keywords as well as labels', () => {
    expect(searchSettings('prettier').map((r) => r.label)).toContain('Format on save');
  });
});
