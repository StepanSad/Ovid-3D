import { describe, expect, it } from 'vitest';
import { LOOK_TARGET_SHARE, approach, lookOffset, lookRange } from '../../src/components/shelf3d/lookAround';

describe('look around the book', () => {
  it('stays put while the pointer is in the middle', () => {
    expect(lookOffset(0, 0, 0, false)).toEqual({ camX: 0, camY: 0, targetX: 0, targetY: 0 });
    expect(lookOffset(0, 0, 1, true)).toEqual({ camX: 0, camY: 0, targetX: 0, targetY: 0 });
  });

  it('follows the pointer: right and up move the camera right and up, within the range', () => {
    const r = lookRange(0);
    expect(lookOffset(1, 1, 0, false)).toMatchObject({ camX: r.x, camY: r.y });
    expect(lookOffset(-1, -1, 0, false)).toMatchObject({ camX: -r.x, camY: -r.y });
    // за межами екрана — не далі краю
    expect(lookOffset(3, -7, 0, false)).toMatchObject({ camX: r.x, camY: -r.y });
  });

  it('reaches further when zoomed in, so the corners of the spread come into view', () => {
    const far = lookRange(0);
    const near = lookRange(1);
    expect(near.x).toBeGreaterThan(far.x);
    expect(near.y).toBeGreaterThan(far.y);
    expect(lookRange(5)).toEqual(near);
    expect(lookRange(-2)).toEqual(far);
  });

  it('by default only slides the book along x and y: the camera looks where it moved, no turning', () => {
    const o = lookOffset(0.8, -0.5, 0.6, false);
    expect(o.targetX).toBe(o.camX);
    expect(o.targetY).toBe(o.camY);
  });

  it('with turning on, the look point moves less than the camera (the same way), so the book is seen from the side', () => {
    expect(LOOK_TARGET_SHARE).toBeGreaterThan(0);
    expect(LOOK_TARGET_SHARE).toBeLessThan(1);
    const o = lookOffset(0.8, -0.5, 0.6, true);
    expect(o.targetX).toBeCloseTo(o.camX * LOOK_TARGET_SHARE);
    expect(o.targetY).toBeCloseTo(o.camY * LOOK_TARGET_SHARE);
    expect(Math.sign(o.targetX)).toBe(Math.sign(o.camX));
  });

  it('eases toward the goal without overshooting, even after a long frame', () => {
    let x = 0;
    for (let i = 0; i < 6; i++) {
      const next = approach(x, 1, 1 / 60, 5);
      expect(next).toBeGreaterThan(x);
      expect(next).toBeLessThan(1);
      x = next;
    }
    // зависання на секунду рахується як 0.1 с — без стрибка в мету
    expect(approach(0, 1, 1, 5)).toBeCloseTo(1 - Math.exp(-0.5));
    expect(approach(0.4, 0, -1, 5)).toBe(0.4);
  });
});
