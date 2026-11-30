import { describe, expect, it } from 'vitest';
import { makeRibbonGeometry, ribbonPath, type RibbonOptions } from '../../src/components/shelf3d/ribbonGeometry';

const opts: RibbonOptions = { width: 0.02, top: 0.5, front: 0.35, inset: 0.08, bend: 0.022, hang: 0.3, notch: 0.016, lift: 0.003, offsetX: 0.04 };

describe('ribbon', () => {
  it('starts on top of the head, bends over the edge and hangs down the spine to the given length', () => {
    const path = ribbonPath(opts);
    expect(path[0]).toEqual({ y: opts.top + opts.lift, z: opts.front - opts.inset });
    for (const p of path) expect(p.z).toBeLessThanOrEqual(opts.front + opts.lift + 1e-9);
    const end = path[path.length - 1];
    expect(end.z).toBeCloseTo(opts.front + opts.lift, 9);
    expect(end.y).toBeCloseTo(opts.top - opts.hang, 9);
    // кожна точка дуги — на однаковій відстані від центру заокруглення (стрічка облягає край, не врізається)
    const r = opts.bend + opts.lift;
    for (const p of path.slice(1, 10)) expect(Math.hypot(p.y - (opts.top - opts.bend), p.z - (opts.front - opts.bend))).toBeCloseTo(r, 9);
  });

  it('builds three vertices per row with a V-notch at the end and stays off the spine title', () => {
    const geo = makeRibbonGeometry(opts);
    const pos = geo.getAttribute('position');
    const rows = ribbonPath(opts).length;
    expect(pos.count).toBe(rows * 3);
    expect(geo.getIndex()!.count).toBe((rows - 1) * 12);
    const last = (rows - 1) * 3;
    expect(pos.getY(last + 1) - pos.getY(last)).toBeCloseTo(opts.notch, 6);
    expect(pos.getY(last + 2)).toBeCloseTo(pos.getY(last), 6);
    expect(pos.getX(last)).toBeCloseTo(opts.offsetX! - opts.width / 2, 6);
    expect(pos.getX(last + 2)).toBeCloseTo(opts.offsetX! + opts.width / 2, 6);
  });
});
