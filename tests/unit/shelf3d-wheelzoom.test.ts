import { describe, expect, it } from 'vitest';
import { ZOOM_EASE, ZOOM_PER_PIXEL, wheelZoomTarget } from '../../src/components/shelf3d/wheelZoom';
import { approach } from '../../src/components/shelf3d/lookAround';

describe('reading zoom with the wheel', () => {
  it('moves the goal in proportion to the scroll: a mouse notch is 0.15, a touchpad nudge is a little', () => {
    expect(wheelZoomTarget(0, -100)).toBeCloseTo(0.15);
    expect(wheelZoomTarget(0.5, 100)).toBeCloseTo(0.35);
    expect(wheelZoomTarget(0.5, -4)).toBeCloseTo(0.5 + 4 * ZOOM_PER_PIXEL);
  });

  it('stays between the whole book and the closest view, and one event never jumps more than two notches', () => {
    expect(wheelZoomTarget(0.95, -100)).toBe(1);
    expect(wheelZoomTarget(0.05, 100)).toBe(0);
    expect(wheelZoomTarget(0, -2000)).toBeCloseTo(0.3);
    expect(wheelZoomTarget(0.4, Number.NaN)).toBe(0.4);
  });

  it('understands line and page scrolling too', () => {
    expect(wheelZoomTarget(0, -3, 1)).toBeCloseTo(3 * 33 * ZOOM_PER_PIXEL);
    expect(wheelZoomTarget(0, -1, 2)).toBeCloseTo(0.3);
  });

  it('glides to the goal over a few frames instead of jumping there', () => {
    let z = 0;
    const seen: number[] = [];
    for (let frame = 0; frame < 30; frame++) {
      z = approach(z, 0.15, 1 / 60, ZOOM_EASE);
      seen.push(z);
    }
    // перший кадр — лише крок дороги, далі ближче й ближче, без перескоку
    expect(seen[0]).toBeGreaterThan(0);
    expect(seen[0]).toBeLessThan(0.15 * 0.2);
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThan(seen[i - 1]);
    expect(seen[seen.length - 1]).toBeGreaterThan(0.15 * 0.95);
  });
});
