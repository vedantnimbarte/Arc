import { describe, expect, it } from 'vitest';
import { layoutModeOf } from '../workspace';
import { useSettings } from '../settings';

describe('default layout', () => {
  it('starts new installs in Tabs', () => {
    // The store's own default, before any saved settings load.
    expect(useSettings.getInitialState().defaultLayoutMode).toBe('standard');
  });

  it('keeps a saved workspace with no layout on Tiles, as it was', () => {
    expect(layoutModeOf([{ id: 'w', name: 'Old workspace' }], 'w')).toBe('tiling');
  });
});
