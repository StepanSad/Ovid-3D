/**
 * Посилка з книжками в 3D: розміри коробки, укладання книжок стосом, де коробка стоїть у кадрі, і розклад анімацій
 * (закрити клапани → скотч → марка → ярлик; штемпель → поїхала; приїхала → скотч геть → клапани відкрито).
 * Чиста математика, без three.js-сцени — щоб перевіряти тестами.
 */

/** Коробка (у одиницях шафи: книжка — 1 заввишки): ширина, висота, глибина, товщина картону */
export const BOX = { w: 1.25, h: 0.46, d: 0.92, wall: 0.014 } as const;

export interface BoxSize {
  w: number;
  h: number;
  d: number;
}

/**
 * Розміри коробок: найменша — для однієї-двох книжок; не влазить — береться наступна (вища й трохи ширша).
 * Книжка лежить обкладинкою догори: довжина ~1 уздовж ширини, ширина обкладинки (≤ 0.78) уздовж глибини.
 */
export const BOX_SIZES: readonly BoxSize[] = [
  { w: BOX.w, h: BOX.h, d: BOX.d },
  { w: 1.34, h: 0.84, d: 0.98 },
  { w: 1.44, h: 1.36, d: 1.05 },
  { w: 1.54, h: 1.9, d: 1.12 },
];

const LARGEST = BOX_SIZES.length - 1;

/** Пів шва між довгими клапанами й зазор торців клапанів від стінок */
export const FLAP_SEAM = 0.0015;

/**
 * Розміри клапанів (ширина, товщина, глибина): довгі — на всю ширину коробки, від завіси до шва посередині; короткі —
 * між передньою й задньою стінками. Грані, що збігаються, мерехтять («битва полігонів»), тож довгі клапани сходяться
 * зі швом 2 × FLAP_SEAM, а не налягають один на одного смугою завширшки з картон, і їхні торці трохи всередині боків;
 * короткі не торкаються стінок.
 */
export function flapSizes(size: BoxSize): { long: [number, number, number]; short: [number, number, number] } {
  const t = BOX.wall;
  return {
    long: [size.w - FLAP_SEAM * 2, t, size.d / 2 - t / 2 - FLAP_SEAM],
    short: [size.d / 2, t, size.d - t * 2 - FLAP_SEAM * 2],
  };
}

/** Скільки книжок (за висотою) вміщує коробка під закритими клапанами */
export function innerHeight(size: BoxSize): number {
  return size.h - BOX.wall * 3;
}

/** Найменша коробка, куди стос заввишки total ляже під клапани; більша за найбільшу — найбільша (тоді книжки тоншають) */
export function boxSizeFor(total: number): number {
  for (let i = 0; i < BOX_SIZES.length; i++) if (total <= innerHeight(BOX_SIZES[i]) + 1e-9) return i;
  return LARGEST;
}

/** Поки пакують, стос може стирчати над краєм коробки на стільки (далі книжки рівномірно тоншають) — щоб не росла вежа */
export const PACK_OVER = 0.4;

/** До якої висоти книжки лежать своєю товщиною: у найбільшій коробці — під клапани (більшої вже нема), в інших — із
 *  запасом над краєм (стос стирчить, клапани не закриються — тоді й береться більша) */
export function stackRoom(sizeIndex: number): number {
  const i = Math.min(LARGEST, Math.max(0, Math.round(sizeIndex)));
  return innerHeight(BOX_SIZES[i]) + (i >= LARGEST ? 0 : PACK_OVER);
}

/** Чи закриються клапани над стосом заввишки total (у найбільшій — завжди: там книжки тоншають) */
export function stackFits(total: number, sizeIndex: number): boolean {
  return sizeIndex >= LARGEST || total <= innerHeight(BOX_SIZES[Math.max(0, sizeIndex)]) + 1e-9;
}

/** Більша коробка: щонайменше на розмір більша за ту, що не закрилась, — і така, куди стос ляже під клапани */
export function biggerBox(total: number, current: number): number {
  return Math.min(LARGEST, Math.max(current + 1, boxSizeFor(total)));
}

/**
 * Колізія клапанів зі стосом. Клапан повертається навколо петлі на краю стінки; стос вище краю на over — клапан
 * упирається в край верхньої книжки й далі не йде. Кут упору — atan2(over, щілина між книжкою й стінкою).
 * Повертає, наскільки клапан може закритися (1 — до кінця, 0 — ані трохи), окремо для довгих і коротких.
 */
export function flapBlock(
  size: BoxSize,
  stackTop: number,
  book: { halfLength: number; halfDepth: number }
): { long: number; short: number } {
  const over = stackTop - (size.h - BOX.wall);
  if (over <= 0) return { long: 1, short: 1 };
  const reach = (gap: number) => {
    const angle = Math.atan2(over, Math.max(0.01, gap));
    return clamp01(1 - angle / FLAP_OPEN);
  };
  return {
    long: reach(size.d / 2 - BOX.wall - book.halfDepth),
    short: reach(size.w / 2 - BOX.wall - book.halfLength),
  };
}

/**
 * «Не влазить»: як і в звичайному закриванні, першими йдуть короткі клапани — впираються в книжки, відскакують, ще раз
 * тиснуть і відкриваються. Довгі вже й не пробують (лягли б поверх коротких, а ті не закрились) — лишаються відкритими,
 * і клапани не проходять одні крізь одних. Далі — одразу більша коробка.
 */
export const JAM_S = 1.5;
export function jamPose(t: number, block: { long: number; short: number }): { shortFlaps: number; longFlaps: number; wiggle: number } {
  // розгін і удар об книжки (0.45), відскок (до 0.62), ще раз натиснути — удар (0.85), відскок (до 1.0), здатися
  // (до 1.5). Без стрибків: кожен відрізок починається там, де скінчився попередній.
  const tryClose = (b: number) => {
    if (t < 0.45) {
      const k = t / 0.45;
      return b * k * k;
    }
    if (t < 0.62) return b - 0.16 * Math.sin((Math.PI / 2) * ((t - 0.45) / 0.17));
    if (t < 0.85) {
      const k = (t - 0.62) / 0.23;
      return b - 0.16 * (1 - k * k);
    }
    if (t < 1.0) return b - 0.1 * Math.sin((Math.PI * (t - 0.85)) / 0.15);
    return b * (1 - easeInOut(clamp01((t - 1.0) / 0.5)));
  };
  // коробка здригається саме в мить удару
  const hit = (at: number) => Math.exp(-((t - at) ** 2) / 0.003);
  const wiggle = 0.035 * Math.sin(t * 70) * (hit(0.46) + 0.7 * hit(0.86));
  // упор біля самого «відкрито» (стос дуже високий): відскок не відкриває клапан ширше, ніж повністю
  return { shortFlaps: clamp01(tryClose(block.short)), longFlaps: 0, wiggle };
}

/** Перекладання в більшу коробку: стара відступає, нова підіймається знизу, книжки перелітають по черзі, стара їде геть */
export const SWAP = { rise: 0.75, firstBook: 0.8, gap: 0.22, flight: 0.6, leave: 0.5 } as const;
export function swapTimes(books: number): { start: (i: number) => number; leaveAt: number; end: number } {
  const lastLand = SWAP.firstBook + Math.max(0, books - 1) * SWAP.gap + SWAP.flight;
  return { start: (i) => SWAP.firstBook + i * SWAP.gap, leaveAt: lastLand, end: lastLand + SWAP.leave };
}

/** Поворот коробки до камери навколо вертикалі (рад) — той самий, що в нахилі коробки в кадрі */
export const BOX_YAW = 0.5;

/** Пів ширини відкритої коробки в кадрі (клапани відхилені назовні, коробку повернуто на BOX_YAW), у одиницях коробки */
export function openHalfWidth(size: BoxSize, yaw = BOX_YAW): number {
  const out = Math.sin(FLAP_OPEN - Math.PI / 2) * (size.d / 2);
  return ((size.w + 2 * out) * Math.cos(yaw) + (size.d + 2 * out) * Math.sin(yaw)) / 2;
}

/** Стара коробка, відставлена вбік, трохи менша */
const ASIDE_SCALE = 0.8;

/**
 * Де обидві коробки під час перекладання, у одиницях коробки від її місця в колонці (x — праворуч, y — вгору).
 * Стара відступає праворуч (угорі — накладна, ліворуч — край вікна), рівно настільки, щоб не зачепити нову
 * відкритими клапанами, і трохи менша. Коли книжки перелетіли — опускається з кадру. Нова тим часом підіймається знизу.
 */
export function swapPlaces(
  t: number,
  books: number,
  oldSize: BoxSize,
  newSize: BoxSize
): { old: { x: number; y: number; scale: number }; fresh: { y: number; rise: number } } {
  const { leaveAt } = swapTimes(books);
  const aside = easeOut(clamp01(t / 0.5));
  const away = easeIn(clamp01((t - leaveAt) / SWAP.leave));
  const rise = easeOut(clamp01((t - 0.15) / (SWAP.rise - 0.15)));
  const sep = openHalfWidth(newSize) + openHalfWidth(oldSize) * ASIDE_SCALE + 0.05;
  return {
    old: { x: sep * aside + 0.3 * away, y: 0.1 * aside - (oldSize.h + 2.4) * away, scale: 1 - (1 - ASIDE_SCALE) * aside },
    fresh: { y: -(1 - rise) * (newSize.h + 1.6), rise },
  };
}

/** Висота кінчиків відкритих клапанів над дном коробки */
export function openFlapTop(size: BoxSize): number {
  return size.h + Math.cos(FLAP_OPEN - Math.PI / 2) * (size.d / 2);
}

/**
 * Переліт книжки з коробки в коробку: угору, над клапанами, і згори вниз у стос (кубічна крива з опорами прямо над
 * обома кінцями, на висоті apex). Не дуга навпростець — та проходила крізь відкритий клапан нової коробки.
 */
export function hop(from: [number, number, number], to: [number, number, number], apex: number, e: number): [number, number, number] {
  const u = 1 - e;
  const a = u * u * u;
  const b = 3 * u * u * e;
  const c = 3 * u * e * e;
  const d = e * e * e;
  // опори: (from.x, apex, from.z) і (to.x, apex, to.z) — по горизонталі книжка просто переходить від одного кінця до іншого
  return [(a + b) * from[0] + (c + d) * to[0], a * from[1] + (b + c) * apex + d * to[1], (a + b) * from[2] + (c + d) * to[2]];
}

/** Висота опор для hop, щоб посередині шляху (де книжка перетинає клапани) центр книжки був не нижче clear */
export function hopApex(fromY: number, toY: number, clear: number): number {
  return Math.max(fromY, toY, (clear - (fromY + toY) / 8) / 0.75);
}

/**
 * Своє світло коробки (вона ближче до камери, ніж прожектори шафи): ключове — згори, спереду, праворуч, і слабше
 * ліворуч. Підібране для малої коробки в масштабі LIGHT_REF_SCALE — її вигляд і є мірилом.
 *
 * Висока коробка під тими самими лампами виходила блідою й пласкою: лампи стояли надто близько до її високого переду
 * (верх майже білий, низ темний), а ліва лампа світила здебільшого в перед. Тож для більшої коробки лампи стоять так
 * само відносно її верху, переду й лівого боку, лише далі — у σ = висота / висота малої разів: по її висоті світло
 * спадає так само м'яко, як по малій. Яскравість кожної лампи — така, щоб «своя» грань (верх — для ключової, лівий
 * бік — для лівої) була освітлена точно як у малої. І що менша коробка в кадрі (k), то ближче лампи у світі — тож
 * яскравість ділимо на (k / LIGHT_REF_SCALE)².
 */
export const LIGHT_REF_SCALE = 0.53;

/** Наскільки далі від вищої коробки стоять лампи (σ) */
function lightSpread(size: BoxSize): number {
  return Math.max(1, size.h / BOX.h);
}

function keyPos(size: BoxSize): [number, number, number] {
  const s = lightSpread(size);
  return [0.56 * size.w, size.h + 0.94 * s, size.d / 2 + 0.84 * s];
}

function fillPos(size: BoxSize): [number, number, number] {
  const s = lightSpread(size);
  return [-(size.w / 2 + 0.575 * s), 0.5 * size.h + 0.37 * s, size.d / 2 + 0.34 * s];
}

/** Освітленість точки лампою з яскравістю 1 (у одиницях коробки): cos кута падіння / r² */
function lit(light: [number, number, number], point: [number, number, number], normal: [number, number, number]): number {
  const v = [light[0] - point[0], light[1] - point[1], light[2] - point[2]];
  const r2 = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
  const cos = (v[0] * normal[0] + v[1] * normal[1] + v[2] * normal[2]) / Math.sqrt(r2);
  return Math.max(0, cos) / r2;
}

/** Ключова — на середині верху; ліва — на середині лівого боку */
const keyOnTop = (size: BoxSize) => lit(keyPos(size), [0, size.h, 0], [0, 1, 0]);
const fillOnLeft = (size: BoxSize) => lit(fillPos(size), [-size.w / 2, size.h / 2, 0], [-1, 0, 0]);

export interface BoxLight {
  pos: [number, number, number];
  intensity: number;
  distance: number;
}
export function boxLights(size: BoxSize, k: number): { key: BoxLight; fill: BoxLight } {
  const s = lightSpread(size);
  const near = Math.max(0.05, k) / LIGHT_REF_SCALE;
  const keyPower = (keyOnTop(BOX_SIZES[0]) / keyOnTop(size)) * near * near;
  const fillPower = (fillOnLeft(BOX_SIZES[0]) / fillOnLeft(size)) * near * near;
  return {
    key: { pos: keyPos(size), intensity: 3.2 * keyPower, distance: 4 * s * near },
    fill: { pos: fillPos(size), intensity: 1.4 * fillPower, distance: 3.5 * s * near },
  };
}

/** Освітленість точки грані (у одиницях коробки, для яскравості ламп у масштабі LIGHT_REF_SCALE) — для тестів і налагодження */
export function boxLightAt(size: BoxSize, point: [number, number, number], normal: [number, number, number]): number {
  const L = boxLights(size, LIGHT_REF_SCALE);
  return L.key.intensity * lit(L.key.pos, point, normal) + L.fill.intensity * lit(L.fill.pos, point, normal);
}
/** Наскільки відкриті клапани відхилені назовні за вертикаль (рад) */
export const FLAP_OPEN = Math.PI / 2 + 0.45;
/** Політ книжки в коробку, с */
export const FLIGHT_S = 0.9;

export type ParcelStage = 'pack' | 'seal' | 'address' | 'send' | 'arrive' | 'unpack' | 'gone';

export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
export const easeOut = (t: number) => 1 - (1 - t) ** 3;
export const easeIn = (t: number) => t * t * t;
/** Частка відрізка [a, b] часу t (0…1), з пом'якшенням */
const span = (t: number, a: number, b: number, ease = easeInOut) => ease(clamp01((t - a) / (b - a)));

/** Вигляд коробки в мить часу: 1 — закрито/наклеєно/видно, 0 — відкрито/немає */
export interface BoxPose {
  /** Короткі клапани (лівий, правий) */
  shortFlaps: number;
  /** Довгі клапани (передній, задній) — лягають поверх коротких */
  longFlaps: number;
  tape: number;
  stamp: number;
  label: number;
  postmark: number;
}

export const OPEN_POSE: BoxPose = { shortFlaps: 0, longFlaps: 0, tape: 0, stamp: 0, label: 0, postmark: 0 };
export const SEALED_POSE: BoxPose = { shortFlaps: 1, longFlaps: 1, tape: 1, stamp: 1, label: 1, postmark: 0 };

/** Пакування: спершу короткі клапани, тоді довгі, скотч уздовж шва, марка, ярлик «Кому» */
export const SEAL_S = 2.0;
export function sealPose(t: number): BoxPose {
  return {
    shortFlaps: span(t, 0, 0.45),
    longFlaps: span(t, 0.3, 0.8),
    tape: span(t, 0.85, 1.25),
    stamp: span(t, 1.3, 1.55, easeOut),
    label: span(t, 1.6, 1.95, easeOut),
    postmark: 0,
  };
}

/** Розпаковування: скотч зривається, довгі клапани, тоді короткі */
export const UNPACK_S = 1.0;
export function unpackPose(t: number): BoxPose {
  return {
    shortFlaps: 1 - span(t, 0.45, 0.95),
    longFlaps: 1 - span(t, 0.25, 0.75),
    tape: 1 - span(t, 0, 0.3),
    stamp: 1,
    label: 1,
    postmark: 1,
  };
}

/** Відправлення: штемпель гасить марку, тоді коробка їде з кадру */
export const SEND_S = 1.2;
export function sendMotion(t: number): { postmark: number; away: number } {
  return { postmark: span(t, 0, 0.3, easeOut), away: span(t, 0.4, 1.2, easeIn) };
}

/** Поява (знизу для пакування, збоку для отримання) і зникнення — 0…1 */
export const ENTER_S = 0.6;
export const GONE_S = 0.55;

export interface Rect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * Шар коробки (своя камера, тож коробка завжди однакова): у якому масштабі вона лягає в колонку. box — її межі на
 * екрані за масштабу 1; більшою за maxFit (звичайний розмір; у режимі марок — більший) не буває; fill — яку частку
 * колонки займати.
 */
export function columnScale(col: Rect, box: Rect, maxFit = 1, fill = 0.96): number {
  const bw = Math.max(1, box.right - box.left);
  const bh = Math.max(1, box.bottom - box.top);
  return Math.max(0, Math.min(maxFit, ((col.right - col.left) * fill) / bw, ((col.bottom - col.top) * fill) / bh));
}

/**
 * Зсув кадру камери коробки (setViewOffset), щоб середина коробки стала посередині колонки. anchor — де на екрані
 * основа коробки (від масштабу вона не рухається); середина меж відходить від неї пропорційно масштабу scale.
 */
export function frameShift(col: Rect, box: Rect, anchor: { x: number; y: number }, scale: number): { x: number; y: number } {
  const cx = anchor.x + ((box.left + box.right) / 2 - anchor.x) * scale;
  const cy = anchor.y + ((box.top + box.bottom) / 2 - anchor.y) * scale;
  return { x: cx - (col.left + col.right) / 2, y: cy - (col.top + col.bottom) / 2 };
}

/**
 * Книжки лежать стосом на дні (обкладинкою догори), одна строго на одній — без спільних площин (z-fighting) і без
 * взаємопроникнення. Якщо стос вищий за коробку — усі книжки рівномірно тоншають (squeeze по їхній товщині), щоб
 * верхня лишалась під клапанами. centers — висоти центрів над дном, squeeze — множник товщини (≤ 1).
 */
export function stackLayout(thicknesses: number[], inner = BOX.h - BOX.wall * 3): { centers: number[]; squeeze: number } {
  const total = thicknesses.reduce((s, t) => s + t, 0);
  const squeeze = total > inner && total > 0 ? inner / total : 1;
  const centers: number[] = [];
  let y = 0;
  for (const t of thicknesses) {
    centers.push(y + (t * squeeze) / 2);
    y += t * squeeze;
  }
  return { centers, squeeze };
}

/** Невеликий поворот кожної книжки в стосі (як поклали рукою), стабільний для книжки */
export function stackYaw(uuid: string): number {
  let h = 2166136261;
  for (let i = 0; i < uuid.length; i++) h = Math.imul(h ^ uuid.charCodeAt(i), 16777619);
  return (((h >>> 0) % 1000) / 1000 - 0.5) * 0.22;
}

/** Точка дуги польоту: квадратична крива через «підкинуту» середину */
export function arc(from: [number, number, number], to: [number, number, number], lift: number, e: number): [number, number, number] {
  const mid: [number, number, number] = [(from[0] + to[0]) / 2, Math.max(from[1], to[1]) + lift, (from[2] + to[2]) / 2];
  const u = 1 - e;
  return [0, 1, 2].map((i) => u * u * from[i] + 2 * u * e * mid[i] + e * e * to[i]) as [number, number, number];
}
