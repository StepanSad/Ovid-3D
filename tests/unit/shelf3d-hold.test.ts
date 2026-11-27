import { describe, expect, it } from 'vitest';
import {
  HOLD_DELAY_MS,
  HOLD_FILL_MS,
  HOLD_TOTAL_MS,
  holdMoveTolerance,
  holdMovedTooFar,
  holdProgress,
  isStretchKind,
} from '../../src/components/shelf3d/holdGesture';

describe('press-and-hold', () => {
  it('shows nothing for an ordinary click, then fills the ring and completes', () => {
    expect(holdProgress(0)).toBe(0);
    expect(holdProgress(HOLD_DELAY_MS)).toBe(0);
    expect(holdProgress(HOLD_DELAY_MS + HOLD_FILL_MS / 2)).toBeCloseTo(0.5);
    expect(holdProgress(HOLD_TOTAL_MS)).toBe(1);
    expect(holdProgress(HOLD_TOTAL_MS * 3)).toBe(1);
    // long enough to be deliberate, short enough not to annoy
    expect(HOLD_TOTAL_MS).toBeGreaterThanOrEqual(600);
    expect(HOLD_TOTAL_MS).toBeLessThanOrEqual(1000);
  });

  it('cancels when the pointer wanders (more slack for fingers)', () => {
    expect(holdMoveTolerance('touch')).toBeGreaterThan(holdMoveTolerance('mouse'));
    expect(holdMovedTooFar({ x: 0, y: 0 }, { x: 3, y: 4 }, 'mouse')).toBe(false);
    expect(holdMovedTooFar({ x: 0, y: 0 }, { x: 6, y: 6 }, 'mouse')).toBe(true);
    expect(holdMovedTooFar({ x: 0, y: 0 }, { x: 6, y: 6 }, 'touch')).toBe(false);
  });

  it('knows which holds turn into a drag', () => {
    expect(isStretchKind('stretch-left')).toBe(true);
    expect(isStretchKind('stretch-top')).toBe(true);
    expect(isStretchKind('add-divider')).toBe(false);
    expect(isStretchKind('remove-divider')).toBe(false);
  });
});
