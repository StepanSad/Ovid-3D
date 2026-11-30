import { describe, expect, it } from 'vitest';
import { BOX_SIZES } from '../../src/components/shelf3d/parcelMotion';
import {
  DEFAULT_PLACEMENT,
  MAX_STAMPS,
  clampOnFace,
  facePoint,
  faceYaw,
  hitFace,
  postmarkPlace,
  rotatedHalf,
  sanitizeStamps,
  stampAt,
  type PlacedStamp,
} from '../../src/components/shelf3d/stampPlacement';

const box = BOX_SIZES[0];
const size = () => [0.2, 0.24] as const;

describe('stamps on the box', () => {
  it('puts a stamp on any wall, by shares of the face, u running left to right as seen from outside', () => {
    expect(facePoint(box, 'front', 0.5, 0.5, 0.004)).toEqual([0, box.h / 2, box.d / 2 + 0.004]);
    expect(facePoint(box, 'front', 0, 1)).toEqual([-box.w / 2, box.h, box.d / 2]);
    // лівий бік: лівий край, як дивишся, — задній, правий — при переді
    expect(facePoint(box, 'left', 0, 0.5)).toEqual([-box.w / 2, box.h / 2, -box.d / 2]);
    expect(facePoint(box, 'left', 1, 0.5)).toEqual([-box.w / 2, box.h / 2, box.d / 2]);
    // правий бік: лівий край — при переді, правий — задній
    expect(facePoint(box, 'right', 0, 0.5)).toEqual([box.w / 2, box.h / 2, box.d / 2]);
    expect(facePoint(box, 'right', 1, 0.5)).toEqual([box.w / 2, box.h / 2, -box.d / 2]);
    // зад: лівий край, як дивишся ззаду, — це правий край коробки
    expect(facePoint(box, 'back', 0, 0.5)).toEqual([box.w / 2, box.h / 2, -box.d / 2]);
    expect(facePoint(box, 'back', 0.5, 0.5, 0.01)[2]).toBeCloseTo(-box.d / 2 - 0.01);
    // площина марки лягає на стінку: нормаль площини (0, 0, 1) повернута назовні
    const outward = (yaw: number) => [Math.sin(yaw), Math.cos(yaw)].map((v) => Math.round(v));
    expect(outward(faceYaw('front'))).toEqual([0, 1]);
    expect(outward(faceYaw('right'))).toEqual([1, 0]);
    expect(outward(faceYaw('back'))).toEqual([0, -1]);
    expect(outward(faceYaw('left'))).toEqual([-1, 0]);
  });

  it('finds which wall the pointer ray meets first, from outside; the lid and the bottom only block', () => {
    // прямо на перед, у середину
    const front = hitFace(box, [0, box.h / 2, 5], [0, 0, -1]);
    expect(front?.face).toBe('front');
    expect(front?.u).toBeCloseTo(0.5);
    expect(front?.v).toBeCloseTo(0.5);
    // збоку зліва, ближче до переду
    const left = hitFace(box, [-5, box.h * 0.25, box.d * 0.3], [1, 0, 0]);
    expect(left?.face).toBe('left');
    expect(left?.u).toBeCloseTo(0.8);
    expect(left?.v).toBeCloseTo(0.25);
    // коробку обернули: справа, ближче до переду — лівий край правої стінки
    const right = hitFace(box, [5, box.h / 2, box.d * 0.3], [-1, 0, 0]);
    expect(right?.face).toBe('right');
    expect(right?.u).toBeCloseTo(0.2);
    // ззаду, правіше (як дивишся ззаду) — тобто ближче до лівого краю коробки
    const back = hitFace(box, [-box.w * 0.25, box.h / 2, -5], [0, 0, 1]);
    expect(back?.face).toBe('back');
    expect(back?.u).toBeCloseTo(0.75);
    // навскіс: спершу влучає в перед — він і є
    expect(hitFace(box, [-1, box.h / 2, 3], [0.3, 0, -0.95])?.face).toBe('front');
    // ще дужче навскіс: перед оминув — і влучив у лівий бік
    expect(hitFace(box, [-3, box.h / 2, 3], [0.6, 0, -0.8])?.face).toBe('left');
    // згори — у клапани зі скотчем, знизу — у дно: туди не ліпимо
    expect(hitFace(box, [0, 3, 0.2], [0, -1, 0])).toBeNull();
    expect(hitFace(box, [0, -3, 0.2], [0, 1, 0])).toBeNull();
    // повз коробку
    expect(hitFace(box, [5, box.h / 2, 5], [0, 0, -1])).toBeNull();
  });

  it('keeps a stamp, turned any way, whole on its face', () => {
    expect(rotatedHalf(0.2, 0.1, 0)).toEqual([0.1, 0.05]);
    const [hx, hy] = rotatedHalf(0.2, 0.1, Math.PI / 2);
    expect(hx).toBeCloseTo(0.05);
    expect(hy).toBeCloseTo(0.1);
    const corner = clampOnFace(box, 'front', 0, 1, 0.2, 0.24, 0);
    expect(corner.u).toBeCloseTo(0.1 / box.w);
    expect(corner.v).toBeCloseTo(1 - 0.12 / box.h);
    // на вужчій грані (лівий бік — завглибшки d) поле інше
    expect(clampOnFace(box, 'left', 0, 0.5, 0.2, 0.24, 0).u).toBeCloseTo(0.1 / box.d);
    // посередині — як є
    expect(clampOnFace(box, 'front', 0.5, 0.5, 0.2, 0.24, 0.3)).toEqual({ u: 0.5, v: 0.5 });
  });

  it('knows which stuck stamp is under the pointer: the one stuck last, turned as it was stuck', () => {
    const stamps: PlacedStamp[] = [
      { id: 'a', face: 'front', u: 0.5, v: 0.5, rot: 0 },
      { id: 'b', face: 'front', u: 0.55, v: 0.5, rot: 0 },
      { id: 'c', face: 'left', u: 0.5, v: 0.5, rot: 0 },
    ];
    expect(stampAt(box, stamps, 'front', 0.52, 0.5, size)).toBe(1);
    expect(stampAt(box, stamps, 'front', 0.44, 0.5, size)).toBe(0);
    expect(stampAt(box, stamps, 'left', 0.5, 0.5, size)).toBe(2);
    expect(stampAt(box, stamps, 'front', 0.95, 0.9, size)).toBe(-1);
    // повернута на 90°: висока стає широкою
    const turned: PlacedStamp[] = [{ id: 'a', face: 'front', u: 0.5, v: 0.5, rot: Math.PI / 2 }];
    const dx = 0.11 / box.w; // 0.11 праворуч — у межах висоти 0.24 / 2, але поза шириною 0.2 / 2
    expect(stampAt(box, turned, 'front', 0.5 + dx, 0.5, size)).toBe(0);
    expect(stampAt(box, [{ ...turned[0], rot: 0 }], 'front', 0.5 + dx, 0.5, size)).toBe(-1);
  });

  it('cancels the first stamp with the postmark, a little lower left, and keeps it on the face', () => {
    const pm = postmarkPlace(box, [DEFAULT_PLACEMENT]);
    expect(pm.face).toBe('front');
    expect(pm.u).toBeLessThan(DEFAULT_PLACEMENT.u);
    expect(pm.v).toBeLessThan(DEFAULT_PLACEMENT.v);
    // марка аж у куті — штемпель усе одно цілий на грані
    const edge = postmarkPlace(box, [{ id: 'x', face: 'left', u: 0.02, v: 0.02, rot: 0 }]);
    expect(edge.face).toBe('left');
    expect(edge.u).toBeGreaterThanOrEqual(0.18 / box.d - 1e-9);
    expect(edge.v).toBeGreaterThanOrEqual(0.1 / box.h - 1e-9);
    // без марок — там, де звична
    expect(postmarkPlace(box, []).face).toBe('front');
  });

  it('reads stamps from a parcel file carefully: only sound records of known stamps, at most MAX_STAMPS', () => {
    const known = (id: string) => id !== 'nope';
    expect(sanitizeStamps(null, known)).toEqual([]);
    expect(sanitizeStamps('x', known)).toEqual([]);
    const raw = [
      { id: 'isle', face: 'front', u: 0.3, v: 0.4, rot: 0.2 },
      { id: 'nope', face: 'front', u: 0.3, v: 0.4, rot: 0 },
      { id: 'sun', face: 'top', u: 0.3, v: 0.4, rot: 0 },
      { id: 'sun', face: 'left', u: Number.NaN, v: 0.4, rot: 0 },
      { id: 'sun', face: 'left', u: 1.7, v: -2, rot: 1 },
      42,
    ];
    expect(sanitizeStamps(raw, known)).toEqual([
      { id: 'isle', face: 'front', u: 0.3, v: 0.4, rot: 0.2 },
      { id: 'sun', face: 'left', u: 1, v: 0, rot: 1 },
    ]);
    const many = Array.from({ length: 20 }, () => ({ id: 'isle', face: 'front', u: 0.5, v: 0.5, rot: 0 }));
    expect(sanitizeStamps(many, known)).toHaveLength(MAX_STAMPS);
  });
});
