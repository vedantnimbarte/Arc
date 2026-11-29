import { describe, expect, it } from 'vitest';
import {
  defaultWidthForView,
  pushRecent,
  RECENT_ROOTS_CAP,
  SIDEBAR_DEFAULT,
  SIDEBAR_MIN,
  SIDEBAR_MAX,
  useFiles,
} from '../files';

describe('defaultWidthForView', () => {
  it('uses the file-tree default for Explorer and Git', () => {
    expect(defaultWidthForView('files')).toBe(SIDEBAR_DEFAULT);
    expect(defaultWidthForView('git')).toBe(SIDEBAR_DEFAULT);
  });

  it('gives SSH / Search a wider default', () => {
    expect(defaultWidthForView('ssh')).toBeGreaterThan(SIDEBAR_DEFAULT);
    expect(defaultWidthForView('search')).toBeGreaterThan(SIDEBAR_DEFAULT);
  });

  it('always returns a width within the clamp range', () => {
    for (const view of ['files', 'git', 'ssh', 'search', 'outline'] as const) {
      const w = defaultWidthForView(view);
      expect(w).toBeGreaterThanOrEqual(SIDEBAR_MIN);
      expect(w).toBeLessThanOrEqual(SIDEBAR_MAX);
    }
  });
});

describe('pushRecent', () => {
  it('puts the newest item first', () => {
    expect(pushRecent(['a', 'b'], 'c', 8)).toEqual(['c', 'a', 'b']);
  });

  it('moves an existing item to the front instead of duplicating it', () => {
    expect(pushRecent(['a', 'b', 'c'], 'c', 8)).toEqual(['c', 'a', 'b']);
  });

  it('drops the oldest past the cap', () => {
    const full = Array.from({ length: RECENT_ROOTS_CAP }, (_, i) => `/p${i}`);
    const next = pushRecent(full, '/new', RECENT_ROOTS_CAP);
    expect(next).toHaveLength(RECENT_ROOTS_CAP);
    expect(next[0]).toBe('/new');
    expect(next).not.toContain(`/p${RECENT_ROOTS_CAP - 1}`);
  });
});

describe('recentRoots', () => {
  it('records local roots from setRoot and skips remote ones', () => {
    useFiles.setState({ recentRoots: [] });
    const { setRoot } = useFiles.getState();
    setRoot('/a');
    setRoot('/b');
    setRoot('ssh://host/srv');
    setRoot('/a');
    expect(useFiles.getState().recentRoots).toEqual(['/a', '/b']);
    useFiles.getState().removeRecentRoot('/b');
    expect(useFiles.getState().recentRoots).toEqual(['/a']);
  });

  it("leaves out roots the user didn't choose, like a terminal cd", () => {
    useFiles.setState({ recentRoots: ['/a'] });
    useFiles.getState().setRoot('/a/sub', { remember: false });
    expect(useFiles.getState().root).toBe('/a/sub');
    expect(useFiles.getState().recentRoots).toEqual(['/a']);
  });
});
