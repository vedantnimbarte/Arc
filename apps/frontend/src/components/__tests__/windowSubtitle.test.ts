import { describe, expect, it } from 'vitest';
import { windowSubtitle } from '../FloatingLayout';

describe('windowSubtitle', () => {
  it("names a terminal by the folder it's in", () => {
    expect(windowSubtitle({ cwd: String.raw`C:\Users\vedan\Projects\Arc` })).toBe('Arc');
    expect(windowSubtitle({ cwd: '/home/v/code/' })).toBe('code');
  });

  it("names an editor by its file's folder, and a preview by its address", () => {
    expect(windowSubtitle({ filePath: '/repo/src/App.tsx', cwd: '/repo' })).toBe('src');
    expect(windowSubtitle({ previewUrl: 'http://localhost:5173/x' })).toBe('localhost:5173');
  });

  it('has nothing to add when it knows nothing', () => {
    expect(windowSubtitle({})).toBeNull();
    expect(windowSubtitle({ previewUrl: 'not a url' })).toBeNull();
  });
});
