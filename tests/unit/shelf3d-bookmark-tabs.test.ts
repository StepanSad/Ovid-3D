import { describe, expect, it } from 'vitest';
import { TAB_SLIDE_IN_S, TAB_SLIDE_OUT_S, tabExtension } from '../../src/components/shelf3d/BookmarkTabs3D';

describe('bookmark tab slide', () => {
  it('slides out quickly and settles softly at the end, like the guide scene', () => {
    expect(tabExtension(0)).toBe(0);
    expect(tabExtension(1)).toBe(1);
    expect(tabExtension(0.5)).toBeCloseTo(0.875, 9);
    // рівномірно до кінця не їде: друга половина руху — лише останні 12,5 %
    expect(tabExtension(0.25)).toBeGreaterThan(0.5);
    expect(tabExtension(-1)).toBe(0);
    expect(tabExtension(2)).toBe(1);
  });

  it('takes under half a second either way', () => {
    expect(TAB_SLIDE_OUT_S).toBeLessThan(0.5);
    expect(TAB_SLIDE_IN_S).toBeLessThan(TAB_SLIDE_OUT_S);
  });
});
