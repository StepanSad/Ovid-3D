/**
 * Шовкова стрічка-ляссе на книжці, що стоїть на полиці (книжка, яку зараз читаєш): виходить з верхнього зрізу між
 * сторінками, перегинається через заокруглений верхній край корінця й звисає по корінцю; кінець — з V-подібним вирізом.
 *
 * Локальні координати книжки: корінець дивиться в +z (його площина — z = front), верх — y = top. Стрічка — смуга
 * вздовж шляху в площині yz, по три вершини в ряду (лівий край, середина, правий край), щоб у кінці зробити виріз.
 */
import * as THREE from 'three';

export interface RibbonOptions {
  /** Ширина стрічки */
  width: number;
  /** Верхній зріз книжки (y) */
  top: number;
  /** Площина корінця (z) */
  front: number;
  /** Звідки стрічка виходить з верхнього зрізу — на стільки вглиб від корінця */
  inset: number;
  /** Радіус заокруглення верхнього краю корінця */
  bend: number;
  /** На скільки звисає по корінцю від верху */
  hang: number;
  /** Глибина V-вирізу на кінці */
  notch: number;
  /** Зазор над поверхнею книжки (проти z-fighting) */
  lift: number;
  /** Зсув уздовж x (щоб стрічка не закривала назву на корінці) */
  offsetX?: number;
}

/** Точки шляху стрічки в площині yz: верхній зріз → дуга навколо краю → униз по корінцю */
export function ribbonPath(o: RibbonOptions): { y: number; z: number }[] {
  const pts: { y: number; z: number }[] = [];
  const r = o.bend + o.lift;
  const cy = o.top - o.bend;
  const cz = o.front - o.bend;
  pts.push({ y: o.top + o.lift, z: o.front - o.inset });
  const ARC = 8;
  for (let i = 0; i <= ARC; i++) {
    const a = (Math.PI / 2) * (1 - i / ARC); // від «угору» (π/2) до «вперед» (0)
    pts.push({ y: cy + r * Math.sin(a), z: cz + r * Math.cos(a) });
  }
  const DOWN = 6;
  for (let i = 1; i <= DOWN; i++) {
    pts.push({ y: cy - ((o.hang - o.bend) * i) / DOWN, z: o.front + o.lift });
  }
  return pts;
}

export function makeRibbonGeometry(o: RibbonOptions): THREE.BufferGeometry {
  const path = ribbonPath(o);
  const x0 = o.offsetX ?? 0;
  const half = o.width / 2;
  const positions: number[] = [];
  const uvs: number[] = [];
  let length = 0;
  const along: number[] = [0];
  for (let i = 1; i < path.length; i++) {
    length += Math.hypot(path[i].y - path[i - 1].y, path[i].z - path[i - 1].z);
    along.push(length);
  }
  path.forEach((p, i) => {
    const last = i === path.length - 1;
    for (let c = 0; c < 3; c++) {
      const x = x0 - half + c * half;
      // кінець стрічки: середина піднята — V-подібний виріз, як у справжнього ляссе
      const y = last && c === 1 ? p.y + o.notch : p.y;
      positions.push(x, y, p.z);
      uvs.push(c / 2, along[i] / length);
    }
  });
  const indices: number[] = [];
  for (let i = 0; i < path.length - 1; i++) {
    for (let c = 0; c < 2; c++) {
      const a = i * 3 + c;
      const b = a + 1;
      const d = a + 3;
      const e = d + 1;
      indices.push(a, d, b, b, d, e);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}
