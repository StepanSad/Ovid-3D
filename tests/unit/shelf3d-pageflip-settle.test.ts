import { describe, expect, it } from 'vitest';
import {
  CURL_R0,
  CURL_R_END,
  SETTLE_FROM,
  SETTLE_TO,
  animatedCorner,
  curlRadiusAt,
  foldedX,
  lerp,
  restReach,
  settleAt,
} from '../../src/components/shelf3d/pageFlipSettle';

const W = 1.2; // ширина аркуша (PAGE_WIDTH у ReadingDesk3D)

/** Усі точки аркуша 0…W (вперед) у положенні «лежить» */
function leafPoints(n = 400) {
  return Array.from({ length: n + 1 }, (_, i) => (W * i) / n);
}

describe('settleAt / curlRadiusAt', () => {
  it('is 0 before the settle range, 1 after it, and never decreases in between', () => {
    expect(settleAt(0)).toBe(0);
    expect(settleAt(SETTLE_FROM)).toBe(0);
    expect(settleAt(SETTLE_TO)).toBe(1);
    expect(settleAt(1)).toBe(1);
    let prev = 0;
    for (let p = 0; p <= 1.0001; p += 0.01) {
      const s = settleAt(p);
      expect(s).toBeGreaterThanOrEqual(prev - 1e-12);
      prev = s;
    }
  });

  it('shrinks the curl radius from the mid-flip value to a tiny one', () => {
    expect(curlRadiusAt(0)).toBe(CURL_R0);
    expect(curlRadiusAt(1)).toBe(CURL_R_END);
    expect(curlRadiusAt(0.5)).toBeLessThan(CURL_R0);
    expect(curlRadiusAt(0.5)).toBeGreaterThan(CURL_R_END);
  });
});

describe('the leaf at rest after a forward flip', () => {
  const roll = curlRadiusAt(1);
  const px = -restReach(W, roll);

  it('puts nothing to the right of the spine, so no old page shows through there', () => {
    for (const x of leafPoints()) expect(foldedX(x, W, px, roll)).toBeLessThanOrEqual(1e-9);
  });

  it('leaves no visible gap between the leaf hinge and the spine', () => {
    const hinge = foldedX(0, W, px, roll);
    expect(hinge).toBeLessThanOrEqual(0);
    expect(hinge).toBeGreaterThan(-0.0002); // соті частки пікселя навіть на екрані 2560×1440 (≈ 540 пікселів на одиницю)
  });

  it('lies on the left page as an exact mirror image and covers it up to the outer edge', () => {
    for (const x of leafPoints().filter((v) => v >= 0.02)) {
      expect(foldedX(x, W, px, roll)).toBeCloseTo(-x, 5);
    }
    expect(foldedX(W, W, px, roll)).toBeCloseTo(-W, 5);
  });

  it('is symmetric for a backward flip', () => {
    const pxPrev = restReach(W, roll);
    for (const x of leafPoints().map((v) => -v)) expect(foldedX(x, -W, pxPrev, roll)).toBeGreaterThanOrEqual(-1e-9);
    const hinge = foldedX(0, -W, pxPrev, roll);
    expect(hinge).toBeGreaterThanOrEqual(0);
    expect(hinge).toBeLessThan(0.0002);
    expect(foldedX(-W, -W, pxPrev, roll)).toBeCloseTo(W, 5);
  });
});

describe('why the old end position left a visible strip', () => {
  it('with the mid-flip radius the hinge stopped ~0.017 short of the spine (≈ 9 px)', () => {
    const px = -restReach(W, CURL_R0);
    const hinge = foldedX(0, W, px, CURL_R0);
    expect(hinge).toBeLessThan(-0.015);
    expect(hinge).toBeGreaterThan(-0.02);
  });
});

describe('animatedCorner (flip after release or a key press)', () => {
  it('is exact at both ends of lerp, so the final value is not off by a rounding error', () => {
    expect(lerp(3, 7, 0)).toBe(3);
    expect(lerp(3, 7, 1)).toBe(7);
  });

  it('starts at the corner and behaves as before until the settle range (linear sweep, radius R0)', () => {
    const start = animatedCorner(0, 'next', W, W);
    expect(start.px).toBeCloseTo(W, 12);
    expect(start.roll).toBe(CURL_R0);
    for (const p of [0.1, 0.4, 0.7, SETTLE_FROM]) {
      const c = animatedCorner(p, 'next', W, W);
      expect(c.settle).toBe(0);
      expect(c.roll).toBe(CURL_R0);
      expect(c.px).toBeCloseTo(lerp(W, -restReach(W, CURL_R0), p), 12);
    }
  });

  it('lies flat well before the last frame: from SETTLE_TO on the leaf is exactly where the static page will be', () => {
    for (const dir of ['next', 'prev'] as const) {
      const cx = dir === 'next' ? W : -W;
      const end = animatedCorner(1, dir, cx, W);
      for (const p of [SETTLE_TO, 0.97, 0.99, 0.999, 1]) {
        const c = animatedCorner(p, dir, cx, W);
        expect(c.px).toBeCloseTo(end.px, 12);
        expect(c.roll).toBeCloseTo(CURL_R_END, 12);
        // нічого за корінцем, край аркуша біля корінця — на відстані соті частки пікселя
        const pts = leafPoints().map((v) => (dir === 'next' ? v : -v));
        for (const x of pts) {
          const y = foldedX(x, cx, c.px, c.roll);
          expect(dir === 'next' ? y : -y).toBeLessThanOrEqual(1e-9);
          // біля корінця (|x| < 0.02) допускаємо відхилення до ≈ 0.0006 від скрутку R_END, далі — точне дзеркало
          expect(y).toBeCloseTo(-x, Math.abs(x) < 0.02 ? 3 : 5);
        }
      }
    }
  });

  it('moves the corner continuously and in one direction (no jumps, no back-and-forth)', () => {
    let prev = animatedCorner(0, 'next', W, W).px;
    let maxStep = 0;
    for (let p = 0.001; p <= 1.0001; p += 0.001) {
      const { px } = animatedCorner(Math.min(1, p), 'next', W, W);
      expect(px).toBeLessThanOrEqual(prev + 1e-12);
      maxStep = Math.max(maxStep, prev - px);
      prev = px;
    }
    expect(maxStep).toBeLessThan(0.02);
  });

  it('mirrors for a backward flip', () => {
    for (const p of [0, 0.3, 0.9, 1]) {
      const a = animatedCorner(p, 'next', W, W);
      const b = animatedCorner(p, 'prev', -W, W);
      expect(b.px).toBeCloseTo(-a.px, 12);
      expect(b.roll).toBeCloseTo(a.roll, 12);
    }
  });
});

describe('the transition keeps the fold valid', () => {
  it('moves every point monotonically towards the final position as the leaf settles (no squeezing)', () => {
    // скруток і кут P міняються разом, точки на одній відстані від складки не перетинаються
    for (let p = SETTLE_FROM; p <= SETTLE_TO; p += 0.02) {
      const s = settleAt(p);
      const r = curlRadiusAt(s);
      const px = -restReach(W, r);
      let prev = Infinity;
      // у ділянці прапорця (за скрутком) відображення x → x' спадає: порядок точок не змінюється
      for (const x of leafPoints().filter((v) => v > Math.PI * r)) {
        const y = foldedX(x, W, px, r);
        expect(y).toBeLessThan(prev);
        prev = y;
      }
    }
  });
});
