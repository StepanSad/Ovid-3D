import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { shelfTabTips, TAB_HEIGHT_FRACTION, tabLaneY, type Bookmark } from '../../src/components/shelf3d/bookmarks';
import {
  makeTabTipsGeometry,
  tipPositions,
  tipX,
  TIP_MIN_GAP,
  TIP_OUT,
  TIP_SINK,
  TIP_THICK,
} from '../../src/components/shelf3d/tabTipGeometry';

const mark = (page: number, color = '#c8553d'): Bookmark => ({ id: `b${page}`, page, color, anchor: '', createdAt: 0 });

describe('shelfTabTips', () => {
  it('places the first page at 0 and the last at 1 through the thickness, keeping the colour', () => {
    expect(shelfTabTips([mark(0), mark(50, '#4a7ab0'), mark(100)], 101)).toEqual([
      { f: 0, color: '#c8553d' },
      { f: 0.5, color: '#4a7ab0' },
      { f: 1, color: '#c8553d' },
    ]);
  });

  it('is empty without bookmarks and clamps pages past an outdated page count', () => {
    expect(shelfTabTips(undefined, 100)).toEqual([]);
    expect(shelfTabTips([], 100)).toEqual([]);
    expect(shelfTabTips([mark(300)], 101)[0].f).toBe(1);
    expect(shelfTabTips([mark(3)], undefined)[0].f).toBe(1);
  });
});

describe('bookmark tab lanes', () => {
  it('keeps the desk tabs where they were: page height 1.75, 0.14 from the top, 0.135 apart, 10 lanes', () => {
    for (let i = 0; i < 25; i++) expect(tabLaneY(i) * 1.75).toBeCloseTo(1.75 / 2 - 0.14 - ((i % 10) + 0.5) * 0.135, 9);
    expect(TAB_HEIGHT_FRACTION * 1.75).toBeCloseTo(0.1, 9);
  });
});

describe('tab tip positions', () => {
  const width = 0.2;

  it('puts the first page by the front cover (+x) and the last by the back, inside the page block', () => {
    expect(tipX(0, width)).toBeGreaterThan(0);
    expect(tipX(1, width)).toBeCloseTo(-tipX(0, width), 9);
    expect(tipX(0.5, width)).toBeCloseTo(0, 9);
    // не на заокругленні палітурки (0.022)
    expect(tipX(0, width) + TIP_THICK / 2).toBeLessThanOrEqual(width / 2 - 0.022 + 1e-9);
    // і на найтоншій книжці лишається між палітурками
    expect(Math.abs(tipX(0, 0.06))).toBeLessThan(0.03);
  });

  it('keeps far-apart bookmarks exactly in place', () => {
    const xs = tipPositions([0, 0.5, 1], width);
    expect(xs[0]).toBeCloseTo(tipX(0, width), 9);
    expect(xs[1]).toBeCloseTo(0, 9);
    expect(xs[2]).toBeCloseTo(tipX(1, width), 9);
  });

  it('fans bookmarks on neighbouring pages apart, whatever the input order', () => {
    const fs = [0.04, 0.044, 0.046, 0.048];
    const xs = tipPositions(fs, 0.28);
    expect(xs[0]).toBeCloseTo(tipX(0.04, 0.28), 9);
    for (let i = 1; i < xs.length; i++) expect(xs[i - 1] - xs[i]).toBeCloseTo(TIP_MIN_GAP, 9);
    const shuffled = tipPositions([0.046, 0.04, 0.048, 0.044], 0.28);
    expect(shuffled).toEqual([xs[2], xs[0], xs[3], xs[1]]);
  });

  it('pushes a crowd at the back cover inwards and squeezes too many into the page block', () => {
    const half = -tipX(1, width);
    const back = tipPositions([1, 1, 1], width);
    expect(back[2]).toBeCloseTo(-half, 9);
    expect(back[1] - back[2]).toBeCloseTo(TIP_MIN_GAP, 9);
    expect(back[0] - back[1]).toBeCloseTo(TIP_MIN_GAP, 9);

    const many = tipPositions(new Array(30).fill(0.5), 0.1);
    const limit = tipX(0, 0.1);
    for (const x of many) expect(Math.abs(x)).toBeLessThanOrEqual(limit + 1e-9);
    const sorted = [...many].sort((a, b) => b - a);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i - 1] - sorted[i]).toBeGreaterThan(0.0015);
  });
});

describe('tab tip geometry', () => {
  const opts = { width: 0.2, height: 1, depth: 0.7 };
  /** Центр і висота k-го язичка (у BoxGeometry 24 вершини, симетричні відносно центру) */
  const part = (geo: THREE.BufferGeometry, k: number) => {
    const pos = geo.getAttribute('position');
    const c = new THREE.Vector3();
    let minY = Infinity;
    let maxY = -Infinity;
    for (let v = k * 24; v < k * 24 + 24; v++) {
      c.x += pos.getX(v) / 24;
      c.y += pos.getY(v) / 24;
      c.z += pos.getZ(v) / 24;
      minY = Math.min(minY, pos.getY(v));
      maxY = Math.max(maxY, pos.getY(v));
    }
    return { c, h: maxY - minY };
  };

  it('sticks one coloured tab per bookmark a few millimetres out of the side edge, each in its own lane', () => {
    expect(makeTabTipsGeometry([], opts)).toBeNull();
    const geo = makeTabTipsGeometry(
      [
        { f: 0, color: '#c8553d' },
        { f: 0.002, color: '#4a7ab0' },
      ],
      opts
    )!;
    expect(geo.getAttribute('position').count).toBe(48);
    geo.computeBoundingBox();
    const box = geo.boundingBox!;
    // боковий зріз — z = −depth/2: назовні на TIP_OUT, між сторінками на TIP_SINK
    expect(box.min.z).toBeCloseTo(-opts.depth / 2 - TIP_OUT, 6);
    expect(box.max.z).toBeCloseTo(-opts.depth / 2 + TIP_SINK, 6);
    // висоти — як смуги на столі; сусідні сторінки в різних смугах, тож обидві стоять точно на своїх місцях
    const a = part(geo, 0);
    const b = part(geo, 1);
    expect(a.c.y).toBeCloseTo(tabLaneY(0) * opts.height, 6);
    expect(b.c.y).toBeCloseTo(tabLaneY(1) * opts.height, 6);
    expect(a.h).toBeCloseTo(TAB_HEIGHT_FRACTION * opts.height, 6);
    expect(a.c.x).toBeCloseTo(tipX(0, opts.width), 6);
    expect(b.c.x).toBeCloseTo(tipX(0.002, opts.width), 6);
    const col = geo.getAttribute('color');
    const red = new THREE.Color('#c8553d');
    const blue = new THREE.Color('#4a7ab0');
    expect([col.getX(0), col.getY(0), col.getZ(0)]).toEqual([red.r, red.g, red.b].map((v) => Math.fround(v)));
    expect([col.getX(24), col.getY(24), col.getZ(24)]).toEqual([blue.r, blue.g, blue.b].map((v) => Math.fround(v)));
  });

  it('fans apart only the bookmarks that end up in the same lane', () => {
    // 11 закладок на сусідніх сторінках: смуг 10, тож 1-ша і 11-та — в одній (верхній)
    const tips = Array.from({ length: 11 }, (_, i) => ({ f: 0.5 + i * 0.0001, color: '#5c9b5a' }));
    const geo = makeTabTipsGeometry(tips, opts)!;
    const first = part(geo, 0);
    const eleventh = part(geo, 10);
    expect(eleventh.c.y).toBeCloseTo(first.c.y, 6);
    expect(Math.abs(first.c.x - eleventh.c.x)).toBeCloseTo(TIP_MIN_GAP, 6);
    // сама у своїй смузі — точно на місці
    expect(part(geo, 5).c.x).toBeCloseTo(tipX(tips[5].f, opts.width), 6);
  });
});
