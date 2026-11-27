import { describe, expect, it } from 'vitest';
import { makeBoxWorldUV } from '../../src/components/shelf3d/boxUV';

/** Діапазон UV однієї грані (по 4 вершини): [minU, maxU, minV, maxV]. */
function faceRange(geo: ReturnType<typeof makeBoxWorldUV>, face: number): [number, number, number, number] {
  const uv = geo.getAttribute('uv');
  const us: number[] = [];
  const vs: number[] = [];
  for (let i = 0; i < 4; i++) {
    us.push(uv.getX(face * 4 + i));
    vs.push(uv.getY(face * 4 + i));
  }
  return [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
}

const spanU = (r: number[]) => r[1] - r[0];
const spanV = (r: number[]) => r[3] - r[2];

describe('makeBoxWorldUV', () => {
  it('a long board: texture density is the same along and across, in world units', () => {
    // дошка 6 × 0.09 × 1.5, плитка 2.4 × 1.2
    const geo = makeBoxWorldUV(6, 0.09, 1.5);
    const front = faceRange(geo, 4); // +z: u→x (6), v→y (0.09)
    expect(spanU(front)).toBeCloseTo(6 / 2.4, 5); // 2.5 плитки вздовж
    expect(spanV(front)).toBeCloseTo(0.09 / 1.2, 5); // 0.075 плитки впоперек: тонка смужка текстури, а не вся
    const top = faceRange(geo, 2); // +y: u→x (6), v→z (1.5)
    expect(spanU(top)).toBeCloseTo(6 / 2.4, 5);
    expect(spanV(top)).toBeCloseTo(1.5 / 1.2, 5);
  });

  it('plain BoxGeometry would have stretched the texture over the whole face (regression guard)', () => {
    const geo = makeBoxWorldUV(6, 0.09, 1.5);
    const front = faceRange(geo, 4);
    // раніше v ∈ [0,1] на 0.09 одиниць (густина ×13 щільніша, ніж вздовж), тепер ≤ 0.1
    expect(spanV(front)).toBeLessThan(0.1);
  });

  it('a vertical post: grain runs up, density matches the board', () => {
    // стійка 0.18 × 3 × 1.6
    const geo = makeBoxWorldUV(0.18, 3, 1.6, { vertical: true });
    const front = faceRange(geo, 4); // +z: u→x, v→y; волокна вздовж y
    expect(spanU(front)).toBeCloseTo(3 / 2.4, 5); // вздовж висоти — довга вісь текстури
    expect(spanV(front)).toBeCloseTo(0.18 / 1.2, 5);
    const side = faceRange(geo, 0); // +x: u→z, v→y
    expect(spanU(side)).toBeCloseTo(3 / 2.4, 5);
    expect(spanV(side)).toBeCloseTo(1.6 / 1.2, 5);
  });

  it('custom tile size scales the UVs', () => {
    const geo = makeBoxWorldUV(4, 1, 1, { tileLen: 1, tileHeight: 1 });
    expect(spanU(faceRange(geo, 4))).toBeCloseTo(4, 5);
  });

  it('keeps the geometry itself unchanged', () => {
    const geo = makeBoxWorldUV(2, 3, 4);
    geo.computeBoundingBox();
    const size = geo.boundingBox!.getSize(new (geo.boundingBox!.min.constructor as any)());
    expect([size.x, size.y, size.z]).toEqual([2, 3, 4]);
    expect(geo.getAttribute('uv').count).toBe(24);
  });
});
