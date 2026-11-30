/**
 * Кінчики закладок на закритій книжці: кольорові язички на кілька міліметрів визирають з бокового зрізу — ті самі
 * паперові закладки, що й на розкритій книжці на столі (BookmarkTabs3D), лише книжку закрито.
 * По товщині — там, де закладка в книжці (shelfTabTips у bookmarks.ts: перша сторінка біля передньої палітурки,
 * остання — біля задньої), по висоті — та сама смуга, що й на столі (tabLaneY), тож язички не налазять один на одного.
 *
 * Координати — як у BookMesh: товщина вздовж x (передня палітурка праворуч, +x), висота — y (середина книжки 0),
 * корінець спереду (+z), боковий зріз — z = −depth/2. На полиці зріз дивиться в стінку шафи, як у справжньої книжки;
 * язички видно, коли книжку взяли з полиці (вона повертається обкладинкою, зріз — праворуч).
 * Одна геометрія з кольорами у вершинах: один виклик малювання на книжку, а затемнення — просто колір матеріалу.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TAB_HEIGHT_FRACTION, tabLane, tabLaneY } from './bookmarks';

export interface TabTip {
  /** Частка товщини блоку: 0 — перша сторінка, 1 — остання */
  f: number;
  color: string;
}

/** Товщина язичка (щільний папір) */
export const TIP_THICK = 0.005;
/** Скільки визирає за зріз (≈5 мм) і скільки сидить між сторінками */
export const TIP_OUT = 0.024;
export const TIP_SINK = 0.02;
/** Найменша відстань між кінчиками в одній смузі (між ними лишається просвіт) */
export const TIP_MIN_GAP = TIP_THICK * 1.75;
/** Заокруглення палітурки (0.022) і півтовщини язичка: кінчик виходить зі сторінок, а не з картону */
const EDGE_MARGIN = 0.026;

/** Наскільки далеко від середини товщини може стояти кінчик (усередині блоку сторінок) */
function halfSpan(width: number): number {
  return Math.max(0, width / 2 - Math.min(EDGE_MARGIN, width * 0.3));
}

/** x кінчика: f = 0 — біля передньої палітурки (праворуч), f = 1 — біля задньої */
export function tipX(f: number, width: number): number {
  const half = halfSpan(width);
  return half - Math.min(1, Math.max(0, f)) * 2 * half;
}

/**
 * x кінчиків однієї смуги: кожен — на місці своєї закладки, але сусідні не ближче за TIP_MIN_GAP (закладки на сусідніх
 * сторінках розходяться віялом, а не злипаються в один кінчик) і всі лишаються в межах блоку сторінок.
 * Якщо закладок так багато, що проміжок не вміщається, — рівномірно по всій товщині.
 */
export function tipPositions(fs: number[], width: number): number[] {
  const xs = fs.map((f) => tipX(f, width));
  const n = xs.length;
  if (n < 2) return xs;
  const half = halfSpan(width);
  const gap = Math.min(TIP_MIN_GAP, (2 * half) / (n - 1));
  const order = xs.map((_, i) => i).sort((a, b) => xs[b] - xs[a] || a - b);
  const p = order.map((i) => xs[i]);
  for (let k = 1; k < n; k++) p[k] = Math.min(p[k], p[k - 1] - gap);
  if (p[n - 1] < -half) {
    p[n - 1] = -half;
    for (let k = n - 2; k >= 0; k--) p[k] = Math.max(p[k], p[k + 1] + gap);
  }
  const out = xs.slice();
  order.forEach((i, k) => {
    out[i] = p[k];
  });
  return out;
}

export interface TabTipsOptions {
  /** Товщина книжки (вздовж x) */
  width: number;
  /** Висота книжки (вздовж y) */
  height: number;
  /** Від корінця до бокового зрізу (вздовж z) */
  depth: number;
}

/** Усі кінчики книжки однією геометрією з кольором у вершинах; null — закладок немає */
export function makeTabTipsGeometry(tips: TabTip[], { width, height, depth }: TabTipsOptions): THREE.BufferGeometry | null {
  if (!tips.length) return null;
  // Кожна закладка має свою смугу по висоті; в одній смузі опиняються лише i-та та (i + кількість смуг)-та —
  // їх розводимо по товщині, якщо вони на сусідніх сторінках.
  const xs = new Array<number>(tips.length);
  const lanes = new Map<number, number[]>();
  tips.forEach((_, i) => lanes.set(tabLane(i), [...(lanes.get(tabLane(i)) ?? []), i]));
  lanes.forEach((members) => {
    const laneXs = tipPositions(
      members.map((i) => tips[i].f),
      width
    );
    members.forEach((i, k) => {
      xs[i] = laneXs[k];
    });
  });
  const color = new THREE.Color();
  const parts = tips.map((t, i) => {
    const box = new THREE.BoxGeometry(TIP_THICK, TAB_HEIGHT_FRACTION * height, TIP_OUT + TIP_SINK);
    box.translate(xs[i], tabLaneY(i) * height, -depth / 2 + (TIP_SINK - TIP_OUT) / 2);
    color.set(t.color);
    const count = box.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    for (let v = 0; v < count; v++) {
      colors[v * 3] = color.r;
      colors[v * 3 + 1] = color.g;
      colors[v * 3 + 2] = color.b;
    }
    box.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return box;
  });
  const merged = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  return merged;
}
