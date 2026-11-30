/**
 * Де марки на коробці: грань (будь-яка зі стінок — коробку можна обертати, Q/E) і місце на ній у частках (u — уздовж
 * ширини грані зліва направо, як її бачиш ззовні, v — від низу до верху), плюс поворот у площині грані. Частки, а не
 * одиниці — тож марки лишаються на своїх місцях і на коробці іншого розміру (більша коробка, коробка в отримувача).
 * Чиста математика: влучання променя в грань, утримання марки в межах грані, яка марка під курсором.
 */
import type { BoxSize } from './parcelMotion';

export type StampFace = 'front' | 'right' | 'back' | 'left';
export const STAMP_FACES: readonly StampFace[] = ['front', 'right', 'back', 'left'];

export interface PlacedStamp {
  /** Марка з каталогу (parcelStamps) */
  id: string;
  face: StampFace;
  u: number;
  v: number;
  /** Поворот у площині грані, рад (проти годинникової, як дивишся на грань) */
  rot: number;
}

/** Скільки марок уміщає одна посилка */
export const MAX_STAMPS = 16;

/** Звичне місце звичної марки — правий верхній кут переду (так її ліпили завжди) */
export const DEFAULT_PLACEMENT: PlacedStamp = { id: 'book', face: 'front', u: 0.86, v: 0.56, rot: -0.07 };

/** Ярлик «Кому» на передній стінці: центр — за x від лівого краю, розмір; по висоті — посередині стінки; нахил */
export const ADDRESS_LABEL = { x: 0.4, w: 0.62, h: 0.3, rot: 0.025 } as const;

/** Марка трохи над картоном; кожна наступна — ще трохи вище, щоб накладені не мерехтіли одна крізь одну */
export const STAMP_LIFT = 0.004;
export const STAMP_STEP = 0.0007;

/**
 * Стінки коробки в площині xz (дно — y = 0, центр дна — x = z = 0): нормаль назовні, напрям u (зліва направо, як
 * дивишся на стінку ззовні) і поворот площини марки навколо вертикалі, щоб вона лягла на стінку.
 */
const WALLS: Record<StampFace, { n: readonly [number, number]; u: readonly [number, number]; yaw: number }> = {
  front: { n: [0, 1], u: [1, 0], yaw: 0 },
  right: { n: [1, 0], u: [0, -1], yaw: Math.PI / 2 },
  back: { n: [0, -1], u: [-1, 0], yaw: Math.PI },
  left: { n: [-1, 0], u: [0, 1], yaw: -Math.PI / 2 },
};

const isSide = (face: StampFace) => face === 'left' || face === 'right';

/** Ширина грані (уздовж u) */
export function faceWidth(size: BoxSize, face: StampFace): number {
  return isSide(face) ? size.d : size.w;
}

/** Як далеко стінка від середини (уздовж її нормалі) */
function wallOffset(size: BoxSize, face: StampFace): number {
  return isSide(face) ? size.w / 2 : size.d / 2;
}

/** Точка грані (u, v) у координатах коробки, піднята на lift уздовж нормалі */
export function facePoint(size: BoxSize, face: StampFace, u: number, v: number, lift = 0): [number, number, number] {
  const w = WALLS[face];
  const out = wallOffset(size, face) + lift;
  const along = (u - 0.5) * faceWidth(size, face);
  return [w.n[0] * out + w.u[0] * along, v * size.h, w.n[1] * out + w.u[1] * along];
}

/** Поворот площини марки навколо вертикалі, щоб вона лягла на грань (локальна x площини — уздовж u) */
export function faceYaw(face: StampFace): number {
  return WALLS[face].yaw;
}

export interface FaceHit {
  face: StampFace;
  u: number;
  v: number;
  /** Відстань уздовж променя */
  t: number;
}

/**
 * Промінь (o + t·d, у координатах коробки) — у яку стінку він влучає першою (ззовні). Верх (клапани зі скотчем) і дно
 * — не для марок: промінь, що спершу влучає туди, нічого не дає.
 */
export function hitFace(size: BoxSize, o: readonly [number, number, number], d: readonly [number, number, number]): FaceHit | null {
  const H = size.h;
  const eps = 1e-9;
  let best: FaceHit | null = null;
  for (const face of STAMP_FACES) {
    const w = WALLS[face];
    // назустріч нормалі — тобто ззовні
    const dn = d[0] * w.n[0] + d[2] * w.n[1];
    if (dn >= -eps) continue;
    const off = wallOffset(size, face);
    const on = o[0] * w.n[0] + o[2] * w.n[1];
    const t = (off - on) / dn;
    if (t <= 0 || (best && t >= best.t)) continue;
    const x = o[0] + d[0] * t;
    const y = o[1] + d[1] * t;
    const z = o[2] + d[2] * t;
    const along = x * w.u[0] + z * w.u[1];
    const fw = faceWidth(size, face);
    if (Math.abs(along) <= fw / 2 && y >= 0 && y <= H) best = { face, u: along / fw + 0.5, v: y / H, t };
  }
  // верх і дно лише заступають
  let blocked = Infinity;
  for (const [plane, dir] of [
    [H, -1],
    [0, 1],
  ] as const) {
    if (d[1] * dir <= eps) continue;
    const t = (plane - o[1]) / d[1];
    const x = o[0] + d[0] * t;
    const z = o[2] + d[2] * t;
    if (t > 0 && Math.abs(x) <= size.w / 2 && Math.abs(z) <= size.d / 2) blocked = Math.min(blocked, t);
  }
  return best && best.t <= blocked ? best : null;
}

/** Пів габариту повернутої марки (w × h, поворот rot) уздовж осей грані */
export function rotatedHalf(w: number, h: number, rot: number): [number, number] {
  const c = Math.abs(Math.cos(rot));
  const s = Math.abs(Math.sin(rot));
  return [(w * c + h * s) / 2, (w * s + h * c) / 2];
}

/** Марка не вилазить за край грані: центр тримаємо на пів габариту повернутої марки від країв */
export function clampOnFace(size: BoxSize, face: StampFace, u: number, v: number, w: number, h: number, rot: number): { u: number; v: number } {
  const [hx, hy] = rotatedHalf(w, h, rot);
  const fw = faceWidth(size, face);
  const mu = Math.min(0.5, hx / fw);
  const mv = Math.min(0.5, hy / size.h);
  return { u: Math.min(1 - mu, Math.max(mu, u)), v: Math.min(1 - mv, Math.max(mv, v)) };
}

/** Яка з наліплених марок під точкою (u, v) грані — найвища, тобто наліплена останньою; -1 — жодна */
export function stampAt(
  size: BoxSize,
  stamps: readonly PlacedStamp[],
  face: StampFace,
  u: number,
  v: number,
  sizeOf: (id: string) => readonly [number, number]
): number {
  const fw = faceWidth(size, face);
  for (let i = stamps.length - 1; i >= 0; i--) {
    const s = stamps[i];
    if (s.face !== face) continue;
    const dx = (u - s.u) * fw;
    const dy = (v - s.v) * size.h;
    // у власних осях марки
    const c = Math.cos(-s.rot);
    const sn = Math.sin(-s.rot);
    const lx = dx * c - dy * sn;
    const ly = dx * sn + dy * c;
    const [w, h] = sizeOf(s.id);
    if (Math.abs(lx) <= w / 2 && Math.abs(ly) <= h / 2) return i;
  }
  return -1;
}

/** Штемпель — на першій марці (трохи ліворуч і нижче, як б'ють на пошті); без марок — там, де звична */
export function postmarkPlace(size: BoxSize, stamps: readonly PlacedStamp[]): { face: StampFace; u: number; v: number } {
  const s = stamps[0] ?? DEFAULT_PLACEMENT;
  const fw = faceWidth(size, s.face);
  // штемпель 0.36 × 0.2: тримаємо цілим на грані
  const u = Math.min(1 - 0.18 / fw, Math.max(0.18 / fw, s.u - 0.1 / fw));
  const v = Math.min(1 - 0.1 / size.h, Math.max(0.1 / size.h, s.v - 0.065 / size.h));
  return { face: s.face, u, v };
}

/** Марки з файлу посилки: лише справні записи відомих марок, не більше MAX_STAMPS */
export function sanitizeStamps(raw: unknown, known: (id: string) => boolean): PlacedStamp[] {
  if (!Array.isArray(raw)) return [];
  const out: PlacedStamp[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const { id, face, u, v, rot } = r as Record<string, unknown>;
    if (typeof id !== 'string' || !known(id)) continue;
    if (!STAMP_FACES.includes(face as StampFace)) continue;
    if (![u, v, rot].every((n) => typeof n === 'number' && Number.isFinite(n))) continue;
    out.push({ id, face: face as StampFace, u: Math.min(1, Math.max(0, u as number)), v: Math.min(1, Math.max(0, v as number)), rot: rot as number });
    if (out.length >= MAX_STAMPS) break;
  }
  return out;
}
