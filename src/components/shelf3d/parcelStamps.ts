/**
 * Поштові марки для посилки: аркуші альбому й самі марки — намальовані на canvas, без файлів. Форми — як у справжніх
 * марок і наліпок: зубчастий прямокутник, арка, дзвін, коло, шестикутник, овал з авіапоштовою облямівкою, ромб,
 * пластир. Людина вибирає марку в альбомі (StampAlbum) і сама наліплює її на коробку (ParcelBox3D); наліплені марки
 * їдуть у файлі посилки, тож друг бачить ту саму коробку.
 *
 * Сюжети — свої, у дусі поштових марок про подорожі: острівець із котами-рибалками, маяк, нічне місто, захід сонця,
 * пляж зі слідами лап, кораблик, рибки, сонце, квіти й пошта.
 */
import { drawKotoposhtaCard, KOTOPOSHTA, makeStampCanvas } from './parcelArt';

export type StampShape =
  | 'perf'
  | 'wide'
  | 'arch'
  | 'bell'
  | 'circle'
  | 'hex'
  | 'oval'
  | 'ellipse'
  | 'diamond'
  | 'plaster'
  | 'label'
  | 'holo'
  | 'diecut'
  | 'card';
/**
 * Аркуші: travel — куди відправляємо; service — хто доставляє (наліпка служби доставки); sea, garden — оплата за вагою
 * (1 марка = 1 кг); special — особливі штампи
 */
export type StampSheetId = 'travel' | 'service' | 'sea' | 'garden' | 'special';

/** Написи на марках (мова програми) */
export interface StampTexts {
  /** «ПОШТА КНИЖОК» на звичній марці */
  post: string;
  /** Номінал звичної марки */
  value: string;
  /** «АВІА» */
  airmail: string;
  /** «КРИХКЕ» */
  fragile: string;
  /** «ВЕРХ» */
  up: string;
  /** «ОБЕРЕЖНО» */
  care: string;
  /** «кг» на гирі штампа «Важке» */
  kg: string;
  /** Назва «котопошти» на її наліпці: «котопошта», англійською «catpost» */
  kotoposhta: string;
}

/** Написи наліпок (без звичної марки — її написи беруться з коробки) */
export type StampLabels = Pick<StampTexts, 'airmail' | 'fragile' | 'up' | 'care' | 'kg' | 'kotoposhta'>;

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface StampDef {
  id: string;
  sheet: StampSheetId;
  shape: StampShape;
  /** Ширина й висота на коробці, у її одиницях (мала коробка — 1.25 × 0.46) */
  size: readonly [number, number];
  /** Сюжет усередині форми: r — поле малюнка; lit — малюнок для коробки під світлом сцени (не для альбому) */
  draw: (g: CanvasRenderingContext2D, r: Rect, texts: StampTexts, lit: boolean) => void;
}

/** Аркуші альбому: колір закладки і марка на ній */
export interface StampSheet {
  id: StampSheetId;
  color: string;
  cover: string;
}

/** Скільки пікселів полотна на одиницю коробки: марка чітка навіть на великій коробці в режимі марок */
export const STAMP_PX = 1200;
/** Фірмові наліпки (дрібна назва служби) — ще в стільки разів щільніше, щоб літери не розпливались навіть навскіс */
export const CARD_PX_SCALE = 2.5;

const PAPER = '#fbf7ee';

/* ───────────────────────────── допоміжне малювання ───────────────────────────── */

/** Детермінований шум (зерно друку, зорі, вікна) — для марки завжди однаковий */
function rng(seed: string): () => number {
  let s = 2166136261;
  for (let i = 0; i < seed.length; i++) s = Math.imul(s ^ seed.charCodeAt(i), 16777619);
  s = s >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100000) / 100000;
  };
}

function linear(g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, stops: [number, string][]): CanvasGradient {
  const gr = g.createLinearGradient(x0, y0, x1, y1);
  for (const [o, c] of stops) gr.addColorStop(o, c);
  return gr;
}

function vertical(g: CanvasRenderingContext2D, r: Rect, stops: [number, string][]): void {
  g.fillStyle = linear(g, 0, r.y, 0, r.y + r.h, stops);
  g.fillRect(r.x, r.y, r.w, r.h);
}

function disk(g: CanvasRenderingContext2D, x: number, y: number, rad: number, color: string | CanvasGradient): void {
  g.fillStyle = color;
  g.beginPath();
  g.arc(x, y, rad, 0, Math.PI * 2);
  g.fill();
}

function sunGlow(g: CanvasRenderingContext2D, x: number, y: number, rad: number, core = '#f8cf4f'): void {
  const glow = g.createRadialGradient(x, y, rad * 0.6, x, y, rad * 2.2);
  glow.addColorStop(0, 'rgba(255, 236, 170, 0.55)');
  glow.addColorStop(1, 'rgba(255, 236, 170, 0)');
  g.fillStyle = glow;
  g.fillRect(x - rad * 2.2, y - rad * 2.2, rad * 4.4, rad * 4.4);
  disk(g, x, y, rad, core);
}

function cloud(g: CanvasRenderingContext2D, x: number, y: number, s: number, color = 'rgba(255, 255, 255, 0.92)'): void {
  g.fillStyle = color;
  g.beginPath();
  g.arc(x, y, s * 0.32, Math.PI * 0.5, Math.PI * 1.5);
  g.arc(x + s * 0.3, y - s * 0.22, s * 0.36, Math.PI, Math.PI * 1.85);
  g.arc(x + s * 0.68, y - s * 0.1, s * 0.3, Math.PI * 1.2, Math.PI * 0.5);
  g.closePath();
  g.fill();
}

/** Смуга води з хвилястим верхом (від yTop до низу поля) */
function water(g: CanvasRenderingContext2D, r: Rect, yTop: number, color: string | CanvasGradient, amp: number, waves: number, phase = 0): void {
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(r.x, r.y + r.h);
  for (let i = 0; i <= 40; i++) {
    const x = r.x + (r.w * i) / 40;
    g.lineTo(x, yTop + Math.sin((i / 40) * Math.PI * 2 * waves + phase) * amp);
  }
  g.lineTo(r.x + r.w, r.y + r.h);
  g.closePath();
  g.fill();
}

/** Короткі світлі мазки на воді */
function ripples(g: CanvasRenderingContext2D, r: Rect, y0: number, y1: number, n: number, seed: string, color = 'rgba(255,255,255,0.55)'): void {
  const rand = rng(seed);
  g.strokeStyle = color;
  g.lineCap = 'round';
  g.lineWidth = Math.max(1.5, r.w * 0.012);
  for (let i = 0; i < n; i++) {
    const x = r.x + rand() * r.w;
    const y = y0 + rand() * (y1 - y0);
    const len = r.w * (0.05 + rand() * 0.08);
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo(x + len / 2, y - len * 0.18, x + len, y);
    g.stroke();
  }
}

/** Ялинка: стовбур і три яруси */
function pine(g: CanvasRenderingContext2D, x: number, yBottom: number, h: number, color = '#2f5d3a'): void {
  g.fillStyle = '#5b3b22';
  g.fillRect(x - h * 0.04, yBottom - h * 0.16, h * 0.08, h * 0.16);
  g.fillStyle = color;
  for (let k = 0; k < 3; k++) {
    const top = yBottom - h + k * h * 0.24;
    const half = h * (0.16 + k * 0.07);
    g.beginPath();
    g.moveTo(x, top);
    g.lineTo(x + half, top + h * 0.42);
    g.lineTo(x - half, top + h * 0.42);
    g.closePath();
    g.fill();
  }
}

/** Кіт, що сидить обличчям до нас: s — зріст, (x, y) — низ посередині */
function cat(g: CanvasRenderingContext2D, x: number, y: number, s: number, fur: string, eyes: string, opts: { tailRight?: boolean } = {}): void {
  const tailDir = opts.tailRight ? 1 : -1;
  // хвіст
  g.strokeStyle = fur;
  g.lineCap = 'round';
  g.lineWidth = s * 0.1;
  g.beginPath();
  g.moveTo(x + tailDir * s * 0.18, y - s * 0.08);
  g.quadraticCurveTo(x + tailDir * s * 0.5, y - s * 0.05, x + tailDir * s * 0.42, y - s * 0.4);
  g.stroke();
  // тулуб
  g.fillStyle = fur;
  g.beginPath();
  g.ellipse(x, y - s * 0.28, s * 0.25, s * 0.29, 0, 0, Math.PI * 2);
  g.fill();
  // голова
  const hy = y - s * 0.68;
  g.beginPath();
  g.ellipse(x, hy, s * 0.22, s * 0.19, 0, 0, Math.PI * 2);
  g.fill();
  // вуха
  for (const sx of [-1, 1]) {
    g.beginPath();
    g.moveTo(x + sx * s * 0.2, hy - s * 0.04);
    g.lineTo(x + sx * s * 0.17, hy - s * 0.28);
    g.lineTo(x + sx * s * 0.04, hy - s * 0.16);
    g.closePath();
    g.fill();
  }
  // очі
  for (const sx of [-1, 1]) disk(g, x + sx * s * 0.085, hy + s * 0.005, s * 0.038, eyes);
  // носик
  g.fillStyle = 'rgba(214, 128, 128, 0.9)';
  g.beginPath();
  g.moveTo(x - s * 0.025, hy + s * 0.06);
  g.lineTo(x + s * 0.025, hy + s * 0.06);
  g.lineTo(x, hy + s * 0.09);
  g.closePath();
  g.fill();
}

/** Котяча мордочка (марка з трьома котами): r — радіус голови */
function catFace(g: CanvasRenderingContext2D, x: number, y: number, r: number, fur: string, eyes: string, stripes?: string): void {
  g.fillStyle = fur;
  for (const sx of [-1, 1]) {
    g.beginPath();
    g.moveTo(x + sx * r * 0.92, y - r * 0.2);
    g.lineTo(x + sx * r * 0.78, y - r * 1.25);
    g.lineTo(x + sx * r * 0.2, y - r * 0.82);
    g.closePath();
    g.fill();
  }
  g.beginPath();
  g.ellipse(x, y, r, r * 0.88, 0, 0, Math.PI * 2);
  g.fill();
  if (stripes) {
    g.strokeStyle = stripes;
    g.lineWidth = r * 0.12;
    g.lineCap = 'round';
    for (const dx of [-0.25, 0, 0.25]) {
      g.beginPath();
      g.moveTo(x + dx * r, y - r * 0.84);
      g.lineTo(x + dx * r * 0.8, y - r * 0.52);
      g.stroke();
    }
  }
  for (const sx of [-1, 1]) {
    g.fillStyle = eyes;
    g.beginPath();
    g.ellipse(x + sx * r * 0.38, y - r * 0.05, r * 0.17, r * 0.2, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#1a1410';
    g.beginPath();
    g.ellipse(x + sx * r * 0.38, y - r * 0.05, r * 0.06, r * 0.16, 0, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = '#d98585';
  g.beginPath();
  g.moveTo(x - r * 0.1, y + r * 0.2);
  g.lineTo(x + r * 0.1, y + r * 0.2);
  g.lineTo(x, y + r * 0.32);
  g.closePath();
  g.fill();
  g.strokeStyle = 'rgba(250, 246, 236, 0.75)';
  g.lineWidth = Math.max(1, r * 0.04);
  for (const sx of [-1, 1]) {
    for (const dy of [0.25, 0.4]) {
      g.beginPath();
      g.moveTo(x + sx * r * 0.3, y + r * dy);
      g.lineTo(x + sx * r * 1.05, y + r * (dy - 0.08 + dy * 0.2));
      g.stroke();
    }
  }
}

/** Рибка: тулуб, хвіст, око; dir = 1 — пливе праворуч */
function fish(g: CanvasRenderingContext2D, x: number, y: number, len: number, body: string, belly: string, dir = 1): void {
  g.save();
  g.translate(x, y);
  g.scale(dir, 1);
  g.fillStyle = body;
  g.beginPath();
  g.moveTo(-len * 0.32, 0);
  g.lineTo(-len * 0.55, -len * 0.18);
  g.lineTo(-len * 0.5, 0);
  g.lineTo(-len * 0.55, len * 0.18);
  g.closePath();
  g.fill();
  g.beginPath();
  g.ellipse(0, 0, len * 0.36, len * 0.17, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = belly;
  g.beginPath();
  g.ellipse(len * 0.03, len * 0.06, len * 0.25, len * 0.07, 0, 0, Math.PI * 2);
  g.fill();
  disk(g, len * 0.2, -len * 0.03, len * 0.035, '#14202e');
  g.restore();
}

/** Слід лапки: подушечка й чотири пальчики, повернутий на a */
function paw(g: CanvasRenderingContext2D, x: number, y: number, s: number, a: number, color: string): void {
  g.save();
  g.translate(x, y);
  g.rotate(a);
  g.fillStyle = color;
  g.beginPath();
  g.ellipse(0, s * 0.18, s * 0.34, s * 0.28, 0, 0, Math.PI * 2);
  g.fill();
  for (const [dx, dy] of [
    [-0.36, -0.22],
    [-0.12, -0.4],
    [0.12, -0.4],
    [0.36, -0.22],
  ]) {
    g.beginPath();
    g.ellipse(dx * s, dy * s, s * 0.13, s * 0.16, 0, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
}

/** Пальма: вигнутий стовбур і віяло листя */
function palm(g: CanvasRenderingContext2D, x: number, y: number, h: number, lean: number, trunk: string, leaf: string): void {
  const tx = x + lean * h;
  const ty = y - h;
  g.strokeStyle = trunk;
  g.lineCap = 'round';
  g.lineWidth = h * 0.07;
  g.beginPath();
  g.moveTo(x, y);
  g.quadraticCurveTo(x + lean * h * 0.15, y - h * 0.6, tx, ty);
  g.stroke();
  g.fillStyle = leaf;
  for (let k = 0; k < 6; k++) {
    const a = -Math.PI + (k / 5) * Math.PI + lean * 0.4;
    const ex = tx + Math.cos(a) * h * 0.48;
    const ey = ty + Math.sin(a) * h * 0.26 + h * 0.14;
    g.beginPath();
    g.moveTo(tx, ty);
    g.quadraticCurveTo((tx + ex) / 2 + Math.sin(a) * h * 0.08, (ty + ey) / 2 - h * 0.12, ex, ey);
    g.quadraticCurveTo((tx + ex) / 2, (ty + ey) / 2 - h * 0.02, tx, ty);
    g.fill();
  }
}

/** Півмісяць: диск, від якого «відкушено» зсунутим диском (на окремому полотні) */
function crescent(g: CanvasRenderingContext2D, x: number, y: number, rad: number, color: string): void {
  const size = Math.ceil(rad * 2 + 4);
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const m = c.getContext('2d');
  if (!m) return;
  disk(m, size / 2, size / 2, rad, color);
  m.globalCompositeOperation = 'destination-out';
  disk(m, size / 2 + rad * 0.45, size / 2 - rad * 0.25, rad * 0.88, '#000');
  g.drawImage(c, x - size / 2, y - size / 2);
}

/** Зерно друку: дрібні світлі й темні цятки */
function grain(g: CanvasRenderingContext2D, r: Rect, seed: string): void {
  const rand = rng(`${seed}-grain`);
  const n = Math.round((r.w * r.h) / 70);
  for (let i = 0; i < n; i++) {
    g.fillStyle = rand() > 0.5 ? 'rgba(255, 250, 235, 0.09)' : 'rgba(40, 28, 16, 0.07)';
    g.fillRect(r.x + rand() * r.w, r.y + rand() * r.h, 1.6, 1.6);
  }
}

function roundRectPath(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, rad: number): void {
  const r = Math.min(rad, w / 2, h / 2);
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** Келих (знак «крихке»): чаша, ніжка, підставка; s — висота, (x, yTop) — середина верху чаші */
function wineGlass(g: CanvasRenderingContext2D, x: number, yTop: number, s: number, color: string): void {
  const bw = s * 0.46;
  const bh = s * 0.44;
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(x - bw / 2, yTop);
  g.lineTo(x + bw / 2, yTop);
  g.bezierCurveTo(x + bw / 2, yTop + bh * 0.75, x + bw * 0.2, yTop + bh, x, yTop + bh);
  g.bezierCurveTo(x - bw * 0.2, yTop + bh, x - bw / 2, yTop + bh * 0.75, x - bw / 2, yTop);
  g.fill();
  g.fillRect(x - s * 0.028, yTop + bh * 0.95, s * 0.056, s * 0.42);
  g.beginPath();
  g.ellipse(x, yTop + s * 0.9, s * 0.2, s * 0.045, 0, 0, Math.PI * 2);
  g.fill();
}

/** Тріщина зигзагом (світлою лінією по малюнку) */
function crack(g: CanvasRenderingContext2D, points: [number, number][], width: number, color: string): void {
  g.strokeStyle = color;
  g.lineWidth = width;
  g.lineJoin = 'miter';
  g.lineCap = 'round';
  g.beginPath();
  points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.stroke();
}

/** Стрілка вгору: древко й наконечник; (x, yTop) — вістря */
function upArrow(g: CanvasRenderingContext2D, x: number, yTop: number, len: number, color: string): void {
  const head = len * 0.36;
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(x, yTop);
  g.lineTo(x + head * 0.62, yTop + head);
  g.lineTo(x - head * 0.62, yTop + head);
  g.closePath();
  g.fill();
  g.fillRect(x - len * 0.085, yTop + head * 0.9, len * 0.17, len - head * 0.9);
}

/** Зірка з п'ятьма променями */
function star(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  g.fillStyle = color;
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r * 0.45 : r;
    const px = x + Math.cos(a) * rr;
    const py = y + Math.sin(a) * rr;
    if (i) g.lineTo(px, py);
    else g.moveTo(px, py);
  }
  g.closePath();
  g.fill();
}

/** Напис по центру, якомога більший, але не ширший за maxW */
function fitText(g: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, size: number, weight = 800, family = "'Literata', Georgia, serif"): void {
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  let s = size;
  g.font = `${weight} ${Math.round(s)}px ${family}`;
  while (g.measureText(text).width > maxW && s > 6) {
    s *= 0.92;
    g.font = `${weight} ${Math.round(s)}px ${family}`;
  }
  g.fillText(text, x, y);
}

/** Райдужний обідок голографічної наліпки: бірюза → синій → фіолет → рожевий */
function holoGradient(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): CanvasGradient {
  const gr = g.createLinearGradient(x, y, x + w, y + h);
  gr.addColorStop(0, '#8ee6ef');
  gr.addColorStop(0.28, '#79a8f4');
  gr.addColorStop(0.52, '#b28cf1');
  gr.addColorStop(0.76, '#f29ad0');
  gr.addColorStop(1, '#9fe6e2');
  return gr;
}

/**
 * Вирізана наліпка: малюнок на окремому полотні, з нього — білий силует, «розсунутий» по колу на border (так виходить
 * край, що йде за обрисом), під ним ледь сірий обідок; зверху — сам малюнок.
 */
function dieCut(g: CanvasRenderingContext2D, W: number, H: number, border: number, draw: (cg: CanvasRenderingContext2D) => void): void {
  const art = document.createElement('canvas');
  art.width = W;
  art.height = H;
  const ag = art.getContext('2d');
  if (!ag) return;
  draw(ag);
  const tint = (color: string) => {
    const s = document.createElement('canvas');
    s.width = W;
    s.height = H;
    const sg = s.getContext('2d')!;
    sg.drawImage(art, 0, 0);
    sg.globalCompositeOperation = 'source-in';
    sg.fillStyle = color;
    sg.fillRect(0, 0, W, H);
    return s;
  };
  const edge = tint('rgba(110, 96, 78, 0.5)');
  const white = tint(PAPER);
  const steps = 28;
  for (const [img, rad] of [
    [edge, border + Math.max(1, border * 0.18)],
    [white, border],
  ] as const) {
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      g.drawImage(img, Math.cos(a) * rad, Math.sin(a) * rad);
    }
    g.drawImage(img, 0, 0);
  }
  g.drawImage(art, 0, 0);
}

/* ───────────────────────────── форми ───────────────────────────── */

/** Обрис форми в прямокутнику (x, y, w, h) */
function shapePath(g: CanvasRenderingContext2D, shape: StampShape, x: number, y: number, w: number, h: number): void {
  g.beginPath();
  switch (shape) {
    case 'perf':
    case 'wide':
      g.rect(x, y, w, h);
      break;
    case 'plaster':
      roundRectPath(g, x, y, w, h, h * 0.5);
      break;
    case 'holo':
    case 'diecut':
    case 'label':
      roundRectPath(g, x, y, w, h, Math.min(w, h) * 0.09);
      break;
    case 'card':
      // фірмова наліпка служби доставки: кути — як у знака
      roundRectPath(g, x, y, w, h, Math.min(w, h) * 0.1);
      break;
    case 'arch': {
      const r = w / 2;
      g.moveTo(x, y + h);
      g.lineTo(x, y + r);
      g.arc(x + r, y + r, r, Math.PI, 0);
      g.lineTo(x + w, y + h);
      g.closePath();
      break;
    }
    case 'bell': {
      // купол, плавні «плечі», рівний низ
      g.moveTo(x, y + h);
      g.lineTo(x, y + h * 0.6);
      g.bezierCurveTo(x, y + h * 0.42, x + w * 0.16, y + h * 0.36, x + w * 0.2, y + h * 0.26);
      g.bezierCurveTo(x + w * 0.24, y + h * 0.06, x + w * 0.38, y, x + w * 0.5, y);
      g.bezierCurveTo(x + w * 0.62, y, x + w * 0.76, y + h * 0.06, x + w * 0.8, y + h * 0.26);
      g.bezierCurveTo(x + w * 0.84, y + h * 0.36, x + w, y + h * 0.42, x + w, y + h * 0.6);
      g.lineTo(x + w, y + h);
      g.closePath();
      break;
    }
    case 'circle':
    case 'oval':
    case 'ellipse':
      g.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      break;
    case 'hex': {
      const cy = y + h / 2;
      g.moveTo(x, cy);
      g.lineTo(x + w * 0.25, y);
      g.lineTo(x + w * 0.75, y);
      g.lineTo(x + w, cy);
      g.lineTo(x + w * 0.75, y + h);
      g.lineTo(x + w * 0.25, y + h);
      g.closePath();
      break;
    }
    case 'diamond':
      g.moveTo(x + w / 2, y);
      g.lineTo(x + w, y + h / 2);
      g.lineTo(x + w / 2, y + h);
      g.lineTo(x, y + h / 2);
      g.closePath();
      break;
  }
}

/** Зубці по краю справжньої марки: півкола, вибиті з паперу */
function perforate(g: CanvasRenderingContext2D, w: number, h: number): void {
  const r = Math.max(3, Math.min(w, h) * 0.032);
  const step = r * 3.2;
  g.save();
  g.globalCompositeOperation = 'destination-out';
  g.fillStyle = '#000';
  const nx = Math.max(2, Math.round(w / step));
  const ny = Math.max(2, Math.round(h / step));
  for (let i = 0; i <= nx; i++) {
    const x = (w * i) / nx;
    disk(g, x, 0, r, '#000');
    disk(g, x, h, r, '#000');
  }
  for (let i = 0; i <= ny; i++) {
    const y = (h * i) / ny;
    disk(g, 0, y, r, '#000');
    disk(g, w, y, r, '#000');
  }
  g.restore();
}

/** Авіапоштова облямівка овалу: червоні й сині навскісні смужки між краєм і малюнком */
function airmailRing(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  g.save();
  shapePath(g, 'ellipse', x, y, w, h);
  g.clip();
  const n = 30;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const R = Math.max(w, h);
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    const a1 = ((i + 0.5) / n) * Math.PI * 2;
    g.fillStyle = i % 2 === 0 ? '#d4573a' : '#2f5d9e';
    g.beginPath();
    g.moveTo(cx, cy);
    g.lineTo(cx + Math.cos(a0) * R, cy + Math.sin(a0) * R);
    g.lineTo(cx + Math.cos(a1) * R, cy + Math.sin(a1) * R);
    g.closePath();
    g.fill();
  }
  g.restore();
}

/* ───────────────────────────── сюжети ───────────────────────────── */

const scenes = {
  /** Острівець серед моря: дві ялинки й двоє котів, білий — з вудкою */
  isle(g: CanvasRenderingContext2D, r: Rect) {
    vertical(g, r, [
      [0, '#7cc0e4'],
      [1, '#cfe9f4'],
    ]);
    sunGlow(g, r.x + r.w * 0.78, r.y + r.h * 0.2, r.w * 0.09);
    cloud(g, r.x + r.w * 0.12, r.y + r.h * 0.3, r.w * 0.28);
    cloud(g, r.x + r.w * 0.55, r.y + r.h * 0.4, r.w * 0.2, 'rgba(255,255,255,0.8)');
    const seaY = r.y + r.h * 0.62;
    water(g, r, seaY, linear(g, 0, seaY, 0, r.y + r.h, [[0, '#3d93c0'], [1, '#26688f']]), r.h * 0.01, 3);
    ripples(g, r, seaY + r.h * 0.06, r.y + r.h * 0.96, 9, 'isle');
    // острівець
    g.fillStyle = '#e8cd92';
    g.beginPath();
    g.ellipse(r.x + r.w * 0.48, seaY + r.h * 0.05, r.w * 0.38, r.h * 0.075, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#6f9b4c';
    g.beginPath();
    g.ellipse(r.x + r.w * 0.44, seaY + r.h * 0.02, r.w * 0.3, r.h * 0.05, 0, Math.PI, 0);
    g.fill();
    // камінь
    g.fillStyle = '#8d939b';
    g.beginPath();
    g.ellipse(r.x + r.w * 0.8, seaY + r.h * 0.06, r.w * 0.08, r.h * 0.04, 0, 0, Math.PI * 2);
    g.fill();
    pine(g, r.x + r.w * 0.24, seaY + r.h * 0.02, r.h * 0.34);
    pine(g, r.x + r.w * 0.4, seaY + r.h * 0.02, r.h * 0.42, '#285233');
    // коти
    cat(g, r.x + r.w * 0.52, seaY + r.h * 0.05, r.h * 0.2, '#25211e', '#f3cf4b');
    cat(g, r.x + r.w * 0.7, seaY + r.h * 0.04, r.h * 0.22, '#f4f1ea', '#6a8fb3', { tailRight: true });
    // вудка й поплавець
    g.strokeStyle = '#6b4a2b';
    g.lineWidth = Math.max(1.5, r.w * 0.012);
    g.beginPath();
    g.moveTo(r.x + r.w * 0.74, seaY - r.h * 0.06);
    g.lineTo(r.x + r.w * 0.95, seaY - r.h * 0.3);
    g.stroke();
    g.strokeStyle = 'rgba(40, 40, 40, 0.6)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(r.x + r.w * 0.95, seaY - r.h * 0.3);
    g.lineTo(r.x + r.w * 0.93, seaY + r.h * 0.16);
    g.stroke();
    disk(g, r.x + r.w * 0.93, seaY + r.h * 0.16, r.w * 0.022, '#d9483b');
  },

  /** Маяк на скелі у високих хвилях */
  lighthouse(g: CanvasRenderingContext2D, r: Rect) {
    vertical(g, r, [
      [0, '#a9c7dc'],
      [1, '#e6eef1'],
    ]);
    const rand = rng('lighthouse');
    g.fillStyle = 'rgba(255,255,255,0.7)';
    for (let i = 0; i < 24; i++) disk(g, r.x + rand() * r.w, r.y + rand() * r.h * 0.55, r.w * (0.006 + rand() * 0.008), 'rgba(255,255,255,0.75)');
    const cx = r.x + r.w * 0.5;
    const base = r.y + r.h * 0.72;
    // промені світла
    g.fillStyle = 'rgba(255, 238, 170, 0.35)';
    g.beginPath();
    g.moveTo(cx, r.y + r.h * 0.2);
    g.lineTo(r.x - r.w * 0.1, r.y + r.h * 0.05);
    g.lineTo(r.x - r.w * 0.1, r.y + r.h * 0.3);
    g.closePath();
    g.fill();
    // вежа
    const topW = r.w * 0.14;
    const botW = r.w * 0.24;
    const top = r.y + r.h * 0.26;
    g.fillStyle = '#f6f2e8';
    g.beginPath();
    g.moveTo(cx - topW / 2, top);
    g.lineTo(cx + topW / 2, top);
    g.lineTo(cx + botW / 2, base);
    g.lineTo(cx - botW / 2, base);
    g.closePath();
    g.fill();
    g.save();
    g.clip();
    g.fillStyle = '#3f7f8c';
    for (const f of [0.36, 0.6]) g.fillRect(cx - botW, r.y + r.h * f, botW * 2, r.h * 0.08);
    g.restore();
    // галерея, ліхтар, дах
    g.fillStyle = '#2d4b57';
    g.fillRect(cx - topW * 0.75, top - r.h * 0.025, topW * 1.5, r.h * 0.03);
    g.fillStyle = '#ffd86b';
    g.fillRect(cx - topW * 0.42, top - r.h * 0.1, topW * 0.84, r.h * 0.075);
    g.fillStyle = '#2d4b57';
    g.beginPath();
    g.moveTo(cx - topW * 0.6, top - r.h * 0.1);
    g.lineTo(cx + topW * 0.6, top - r.h * 0.1);
    g.lineTo(cx, top - r.h * 0.17);
    g.closePath();
    g.fill();
    // скеля
    g.fillStyle = '#6f7880';
    g.beginPath();
    g.ellipse(cx, base + r.h * 0.03, r.w * 0.3, r.h * 0.07, 0, Math.PI, 0);
    g.fill();
    // хвилі з гребенями
    const seaY = r.y + r.h * 0.74;
    water(g, r, seaY, linear(g, 0, seaY, 0, r.y + r.h, [[0, '#2f6f9e'], [1, '#1d4a73']]), r.h * 0.03, 2.5, 0.6);
    g.strokeStyle = 'rgba(255,255,255,0.9)';
    g.lineWidth = Math.max(2, r.w * 0.02);
    g.lineCap = 'round';
    for (const [fx, fy, s] of [
      [0.12, 0.78, 1],
      [0.62, 0.82, 0.8],
      [0.38, 0.9, 0.9],
      [0.86, 0.92, 0.7],
    ]) {
      const x = r.x + r.w * fx;
      const y = r.y + r.h * fy;
      const k = r.w * 0.12 * s;
      g.beginPath();
      g.arc(x, y, k * 0.6, Math.PI * 1.1, Math.PI * 1.95);
      g.quadraticCurveTo(x + k * 0.5, y + k * 0.1, x + k * 0.2, y + k * 0.2);
      g.stroke();
    }
  },

  /** Нічне місто під півмісяцем */
  night(g: CanvasRenderingContext2D, r: Rect) {
    vertical(g, r, [
      [0, '#16204a'],
      [1, '#33478a'],
    ]);
    const rand = rng('night');
    for (let i = 0; i < 40; i++) {
      const s = r.w * (0.004 + rand() * 0.008);
      disk(g, r.x + rand() * r.w, r.y + rand() * r.h * 0.6, s, `rgba(255, 246, 214, ${0.5 + rand() * 0.5})`);
    }
    crescent(g, r.x + r.w * 0.68, r.y + r.h * 0.26, r.w * 0.11, '#f6e7a8');
    // пагорб і будинки
    g.fillStyle = '#1f2b5e';
    g.beginPath();
    g.ellipse(r.x + r.w * 0.2, r.y + r.h * 0.95, r.w * 0.5, r.h * 0.22, 0, Math.PI, 0);
    g.fill();
    const blocks = [
      [0.38, 0.62, 0.12],
      [0.5, 0.5, 0.1],
      [0.6, 0.58, 0.12],
      [0.72, 0.46, 0.09],
      [0.81, 0.6, 0.14],
    ];
    for (const [fx, fy, fw] of blocks) {
      const x = r.x + r.w * fx;
      const y = r.y + r.h * fy;
      const w = r.w * fw;
      g.fillStyle = '#111a3c';
      g.fillRect(x, y, w, r.y + r.h - y);
      for (let wy = y + r.h * 0.04; wy < r.y + r.h - r.h * 0.04; wy += r.h * 0.07) {
        for (let wx = x + w * 0.2; wx < x + w - w * 0.2; wx += w * 0.32) {
          if (rand() > 0.45) {
            g.fillStyle = rand() > 0.3 ? '#ffd56b' : '#ffeaa6';
            g.fillRect(wx, wy, w * 0.16, r.h * 0.035);
          }
        }
      }
    }
  },

  /** Захід сонця над морем, пальма */
  sunset(g: CanvasRenderingContext2D, r: Rect) {
    vertical(g, r, [
      [0, '#f6a96b'],
      [0.55, '#fbd88f'],
      [1, '#fbd88f'],
    ]);
    const horizon = r.y + r.h * 0.6;
    // промені
    const cx = r.x + r.w * 0.58;
    g.fillStyle = 'rgba(255, 246, 214, 0.45)';
    for (let k = 0; k < 9; k++) {
      const a = Math.PI + (k / 8) * Math.PI;
      g.beginPath();
      g.moveTo(cx, horizon);
      g.lineTo(cx + Math.cos(a - 0.07) * r.w, horizon + Math.sin(a - 0.07) * r.w);
      g.lineTo(cx + Math.cos(a + 0.07) * r.w, horizon + Math.sin(a + 0.07) * r.w);
      g.closePath();
      g.fill();
    }
    g.save();
    g.beginPath();
    g.rect(r.x, r.y, r.w, horizon - r.y);
    g.clip();
    disk(g, cx, horizon, r.w * 0.17, '#f27c3c');
    g.restore();
    g.fillStyle = linear(g, 0, horizon, 0, r.y + r.h, [
      [0, '#3c9fae'],
      [1, '#2a6f8a'],
    ]);
    g.fillRect(r.x, horizon, r.w, r.y + r.h - horizon);
    g.strokeStyle = 'rgba(252, 196, 120, 0.85)';
    g.lineCap = 'round';
    g.lineWidth = Math.max(2, r.h * 0.018);
    for (let k = 0; k < 5; k++) {
      const y = horizon + r.h * (0.05 + k * 0.07);
      const half = r.w * (0.16 - k * 0.02);
      g.beginPath();
      g.moveTo(cx - half, y);
      g.lineTo(cx + half, y);
      g.stroke();
    }
    palm(g, r.x + r.w * 0.16, r.y + r.h * 1.02, r.h * 0.7, 0.32, '#6b4a2b', '#2f6b3a');
  },

  /** Пляж навскіс: море, піна, сліди лап, сонце */
  beach(g: CanvasRenderingContext2D, r: Rect) {
    vertical(g, r, [
      [0, '#bfe3f3'],
      [1, '#e9f4f6'],
    ]);
    sunGlow(g, r.x + r.w * 0.74, r.y + r.h * 0.24, r.w * 0.08);
    // море — ліворуч угорі, пісок — праворуч унизу
    g.fillStyle = '#58b6c4';
    g.beginPath();
    g.moveTo(r.x, r.y + r.h * 0.34);
    g.lineTo(r.x + r.w * 0.5, r.y + r.h * 0.36);
    g.lineTo(r.x + r.w * 0.36, r.y + r.h);
    g.lineTo(r.x, r.y + r.h);
    g.closePath();
    g.fill();
    g.fillStyle = '#ecd29a';
    g.beginPath();
    g.moveTo(r.x + r.w * 0.5, r.y + r.h * 0.36);
    g.lineTo(r.x + r.w, r.y + r.h * 0.38);
    g.lineTo(r.x + r.w, r.y + r.h);
    g.lineTo(r.x + r.w * 0.36, r.y + r.h);
    g.closePath();
    g.fill();
    // піна вздовж берега
    g.strokeStyle = 'rgba(255,255,255,0.95)';
    g.lineWidth = Math.max(2, r.w * 0.02);
    g.lineCap = 'round';
    g.beginPath();
    for (let i = 0; i <= 12; i++) {
      const t = i / 12;
      const x = r.x + r.w * (0.5 - 0.14 * t) + Math.sin(t * 18) * r.w * 0.012;
      const y = r.y + r.h * (0.36 + 0.64 * t);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
    // сліди лап
    const pawColor = 'rgba(150, 112, 62, 0.55)';
    for (let i = 0; i < 5; i++) {
      const t = i / 4;
      const x = r.x + r.w * (0.62 + 0.18 * t) + (i % 2 ? r.w * 0.04 : -r.w * 0.04);
      const y = r.y + r.h * (0.9 - 0.42 * t);
      paw(g, x, y, r.w * 0.045, -0.5, pawColor);
    }
    // листок пальми в куті
    g.fillStyle = '#4e8f4c';
    g.beginPath();
    g.moveTo(r.x + r.w, r.y + r.h * 0.72);
    g.quadraticCurveTo(r.x + r.w * 0.82, r.y + r.h * 0.72, r.x + r.w * 0.74, r.y + r.h * 0.94);
    g.quadraticCurveTo(r.x + r.w * 0.9, r.y + r.h * 0.86, r.x + r.w, r.y + r.h * 0.88);
    g.closePath();
    g.fill();
  },

  /** Кораблик під вітрилами */
  sail(g: CanvasRenderingContext2D, r: Rect) {
    vertical(g, r, [
      [0, '#9ccbe6'],
      [1, '#e3f1f5'],
    ]);
    cloud(g, r.x + r.w * 0.62, r.y + r.h * 0.22, r.w * 0.3);
    const seaY = r.y + r.h * 0.66;
    water(g, r, seaY, linear(g, 0, seaY, 0, r.y + r.h, [[0, '#4a95c2'], [1, '#2b6893']]), r.h * 0.012, 2.5);
    ripples(g, r, seaY + r.h * 0.08, r.y + r.h * 0.95, 7, 'sail');
    const cx = r.x + r.w * 0.48;
    // вітрила
    g.fillStyle = '#fbf8f1';
    g.beginPath();
    g.moveTo(cx, r.y + r.h * 0.2);
    g.lineTo(cx, seaY - r.h * 0.04);
    g.lineTo(cx - r.w * 0.28, seaY - r.h * 0.06);
    g.closePath();
    g.fill();
    g.fillStyle = '#efe6d2';
    g.beginPath();
    g.moveTo(cx + r.w * 0.02, r.y + r.h * 0.28);
    g.lineTo(cx + r.w * 0.02, seaY - r.h * 0.05);
    g.lineTo(cx + r.w * 0.22, seaY - r.h * 0.06);
    g.closePath();
    g.fill();
    // щогла й прапорець
    g.strokeStyle = '#5b3b22';
    g.lineWidth = Math.max(1.5, r.w * 0.012);
    g.beginPath();
    g.moveTo(cx + r.w * 0.01, r.y + r.h * 0.16);
    g.lineTo(cx + r.w * 0.01, seaY);
    g.stroke();
    g.fillStyle = '#d4573a';
    g.beginPath();
    g.moveTo(cx + r.w * 0.01, r.y + r.h * 0.16);
    g.lineTo(cx + r.w * 0.1, r.y + r.h * 0.19);
    g.lineTo(cx + r.w * 0.01, r.y + r.h * 0.22);
    g.closePath();
    g.fill();
    // корпус
    g.fillStyle = '#8a4a2f';
    g.beginPath();
    g.moveTo(cx - r.w * 0.3, seaY - r.h * 0.02);
    g.lineTo(cx + r.w * 0.28, seaY - r.h * 0.02);
    g.lineTo(cx + r.w * 0.2, seaY + r.h * 0.07);
    g.lineTo(cx - r.w * 0.22, seaY + r.h * 0.07);
    g.closePath();
    g.fill();
  },

  /** Три рибки у віконці */
  fish3(g: CanvasRenderingContext2D, r: Rect) {
    vertical(g, r, [
      [0, '#1d3557'],
      [1, '#26476f'],
    ]);
    const rand = rng('fish3');
    for (let i = 0; i < 12; i++) {
      g.strokeStyle = 'rgba(200, 230, 255, 0.45)';
      g.lineWidth = 1.2;
      g.beginPath();
      g.arc(r.x + rand() * r.w, r.y + rand() * r.h, r.w * (0.015 + rand() * 0.02), 0, Math.PI * 2);
      g.stroke();
    }
    for (let k = 0; k < 3; k++) fish(g, r.x + r.w * (0.5 + (k % 2 ? 0.06 : -0.04)), r.y + r.h * (0.36 + k * 0.2), r.w * 0.62, '#62aee6', '#b9e0f7', k % 2 ? -1 : 1);
  },

  /** Золота рибка серед бульбашок */
  goldfish(g: CanvasRenderingContext2D, r: Rect) {
    vertical(g, r, [
      [0, '#3d7fc0'],
      [1, '#20508a'],
    ]);
    g.strokeStyle = 'rgba(210, 236, 255, 0.7)';
    g.lineWidth = Math.max(1.2, r.w * 0.01);
    for (const [fx, fy, fr] of [
      [0.78, 0.2, 0.04],
      [0.84, 0.32, 0.025],
      [0.72, 0.36, 0.02],
    ]) {
      g.beginPath();
      g.arc(r.x + r.w * fx, r.y + r.h * fy, r.w * fr, 0, Math.PI * 2);
      g.stroke();
    }
    const x = r.x + r.w * 0.46;
    const y = r.y + r.h * 0.56;
    const len = r.w * 0.72;
    // прозорі хвостові плавці
    g.fillStyle = 'rgba(247, 150, 60, 0.6)';
    g.beginPath();
    g.moveTo(x - len * 0.25, y);
    g.quadraticCurveTo(x - len * 0.62, y - len * 0.4, x - len * 0.58, y - len * 0.05);
    g.quadraticCurveTo(x - len * 0.7, y + len * 0.3, x - len * 0.25, y);
    g.fill();
    fish(g, x, y, len, '#f28a2e', '#ffc46b', 1);
    g.fillStyle = 'rgba(247, 150, 60, 0.75)';
    g.beginPath();
    g.moveTo(x - len * 0.05, y - len * 0.14);
    g.quadraticCurveTo(x + len * 0.02, y - len * 0.34, x + len * 0.12, y - len * 0.15);
    g.closePath();
    g.fill();
  },

  /** Усміхнене сонце в променях */
  sun(g: CanvasRenderingContext2D, r: Rect) {
    g.fillStyle = '#bfe1f2';
    g.fillRect(r.x, r.y, r.w, r.h);
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    g.fillStyle = '#e9f6fb';
    for (let k = 0; k < 16; k += 2) {
      const a0 = (k / 16) * Math.PI * 2;
      const a1 = ((k + 1) / 16) * Math.PI * 2;
      const R = Math.max(r.w, r.h);
      g.beginPath();
      g.moveTo(cx, cy);
      g.lineTo(cx + Math.cos(a0) * R, cy + Math.sin(a0) * R);
      g.lineTo(cx + Math.cos(a1) * R, cy + Math.sin(a1) * R);
      g.closePath();
      g.fill();
    }
    const rad = r.w * 0.24;
    disk(g, cx, cy, rad * 1.12, '#f39a3a');
    disk(g, cx, cy, rad, '#f8cf4f');
    // заплющені очі, щічки, усмішка
    g.strokeStyle = '#7a4a1c';
    g.lineWidth = Math.max(1.5, rad * 0.08);
    g.lineCap = 'round';
    for (const sx of [-1, 1]) {
      g.beginPath();
      g.arc(cx + sx * rad * 0.36, cy - rad * 0.08, rad * 0.14, Math.PI * 1.1, Math.PI * 1.9);
      g.stroke();
      disk(g, cx + sx * rad * 0.55, cy + rad * 0.22, rad * 0.13, 'rgba(240, 120, 90, 0.45)');
    }
    g.beginPath();
    g.arc(cx, cy + rad * 0.12, rad * 0.32, Math.PI * 0.15, Math.PI * 0.85);
    g.stroke();
  },

  /** Гілочка з листям */
  sprig(g: CanvasRenderingContext2D, r: Rect) {
    vertical(g, r, [
      [0, '#f6efd9'],
      [1, '#efe4c6'],
    ]);
    g.strokeStyle = '#4e7a3a';
    g.lineWidth = Math.max(1.5, r.w * 0.018);
    g.lineCap = 'round';
    const x0 = r.x + r.w * 0.45;
    const y0 = r.y + r.h * 0.92;
    const x1 = r.x + r.w * 0.58;
    const y1 = r.y + r.h * 0.1;
    g.beginPath();
    g.moveTo(x0, y0);
    g.quadraticCurveTo(r.x + r.w * 0.6, r.y + r.h * 0.5, x1, y1);
    g.stroke();
    for (let k = 0; k < 7; k++) {
      const t = 0.12 + k * 0.12;
      const px = (1 - t) * (1 - t) * x0 + 2 * (1 - t) * t * (r.x + r.w * 0.6) + t * t * x1;
      const py = (1 - t) * (1 - t) * y0 + 2 * (1 - t) * t * (r.y + r.h * 0.5) + t * t * y1;
      const side = k % 2 ? 1 : -1;
      const len = r.w * (0.24 - k * 0.018);
      g.fillStyle = k % 3 === 0 ? '#5d9147' : '#6fa357';
      g.save();
      g.translate(px, py);
      g.rotate(side * 0.9 - 0.2);
      g.beginPath();
      g.moveTo(0, 0);
      g.quadraticCurveTo(len * 0.5 * side, -len * 0.35, len * side, 0);
      g.quadraticCurveTo(len * 0.5 * side, len * 0.25, 0, 0);
      g.fill();
      g.restore();
    }
  },

  /** Тюльпан і ромашка */
  tulip(g: CanvasRenderingContext2D, r: Rect) {
    vertical(g, r, [
      [0, '#cfe6f3'],
      [1, '#eef6f8'],
    ]);
    const cx = r.x + r.w * 0.5;
    g.strokeStyle = '#4e8a3e';
    g.lineWidth = Math.max(2, r.w * 0.025);
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(cx, r.y + r.h * 0.88);
    g.quadraticCurveTo(cx - r.w * 0.04, r.y + r.h * 0.6, cx, r.y + r.h * 0.42);
    g.stroke();
    g.fillStyle = '#5c9a48';
    g.beginPath();
    g.moveTo(cx, r.y + r.h * 0.78);
    g.quadraticCurveTo(cx - r.w * 0.28, r.y + r.h * 0.66, cx - r.w * 0.2, r.y + r.h * 0.5);
    g.quadraticCurveTo(cx - r.w * 0.1, r.y + r.h * 0.66, cx, r.y + r.h * 0.78);
    g.fill();
    // чашечка тюльпана
    g.fillStyle = '#e4574e';
    g.beginPath();
    g.moveTo(cx - r.w * 0.14, r.y + r.h * 0.26);
    g.lineTo(cx - r.w * 0.07, r.y + r.h * 0.33);
    g.lineTo(cx, r.y + r.h * 0.24);
    g.lineTo(cx + r.w * 0.07, r.y + r.h * 0.33);
    g.lineTo(cx + r.w * 0.14, r.y + r.h * 0.26);
    g.quadraticCurveTo(cx + r.w * 0.15, r.y + r.h * 0.46, cx, r.y + r.h * 0.46);
    g.quadraticCurveTo(cx - r.w * 0.15, r.y + r.h * 0.46, cx - r.w * 0.14, r.y + r.h * 0.26);
    g.fill();
    // ромашка збоку
    const dx = cx + r.w * 0.2;
    const dy = r.y + r.h * 0.62;
    g.strokeStyle = '#4e8a3e';
    g.lineWidth = Math.max(1.5, r.w * 0.015);
    g.beginPath();
    g.moveTo(dx, dy);
    g.quadraticCurveTo(dx - r.w * 0.06, r.y + r.h * 0.78, cx + r.w * 0.04, r.y + r.h * 0.86);
    g.stroke();
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      g.fillStyle = '#fffaf0';
      g.beginPath();
      g.ellipse(dx + Math.cos(a) * r.w * 0.045, dy + Math.sin(a) * r.w * 0.045, r.w * 0.035, r.w * 0.016, a, 0, Math.PI * 2);
      g.fill();
    }
    disk(g, dx, dy, r.w * 0.025, '#f2c14e');
  },

  /** Рожева квітка в овалі */
  daisy(g: CanvasRenderingContext2D, r: Rect) {
    vertical(g, r, [
      [0, '#f3c7d6'],
      [1, '#eab3c6'],
    ]);
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    const rad = Math.min(r.w, r.h) * 0.3;
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      disk(g, cx + Math.cos(a) * rad * 0.6, cy + Math.sin(a) * rad * 0.6, rad * 0.45, '#9b6fb8');
    }
    disk(g, cx, cy, rad * 0.42, '#f6d36b');
    const rand = rng('daisy');
    for (let i = 0; i < 10; i++) {
      const a = rand() * Math.PI * 2;
      disk(g, cx + Math.cos(a) * rad * 0.22, cy + Math.sin(a) * rad * 0.22, rad * 0.05, '#d9a83a');
    }
    for (const [fx, fy] of [
      [0.18, 0.3],
      [0.82, 0.7],
    ]) {
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2;
        disk(g, r.x + r.w * fx + Math.cos(a) * rad * 0.16, r.y + r.h * fy + Math.sin(a) * rad * 0.16, rad * 0.12, '#fbe6ee');
      }
    }
  },

  /** Троє котячих мордочок */
  cats3(g: CanvasRenderingContext2D, r: Rect) {
    vertical(g, r, [
      [0, '#4f7a55'],
      [1, '#3c6344'],
    ]);
    const rad = Math.min(r.h * 0.3, r.w * 0.11);
    catFace(g, r.x + r.w * 0.2, r.y + r.h * 0.56, rad, '#26211d', '#f3cf4b');
    catFace(g, r.x + r.w * 0.5, r.y + r.h * 0.56, rad, '#e08a3e', '#8fc46a', '#b8642a');
    catFace(g, r.x + r.w * 0.8, r.y + r.h * 0.56, rad, '#9aa0a8', '#7ab4e0');
  },

  /** Пластир із сердечком */
  heart(g: CanvasRenderingContext2D, r: Rect) {
    g.fillStyle = '#e8b892';
    g.fillRect(r.x, r.y, r.w, r.h);
    const rand = rng('heart');
    for (let i = 0; i < 16; i++) {
      const left = i < 8;
      const x = left ? r.x + r.w * (0.06 + rand() * 0.2) : r.x + r.w * (0.74 + rand() * 0.2);
      disk(g, x, r.y + r.h * (0.22 + rand() * 0.56), r.h * 0.035, 'rgba(150, 96, 60, 0.35)');
    }
    g.fillStyle = '#f6ead9';
    g.beginPath();
    roundRectPath(g, r.x + r.w * 0.32, r.y + r.h * 0.12, r.w * 0.36, r.h * 0.76, r.h * 0.12);
    g.fill();
    const cx = r.x + r.w * 0.5;
    const cy = r.y + r.h * 0.52;
    const s = r.h * 0.42;
    g.fillStyle = '#d6403a';
    g.beginPath();
    g.moveTo(cx, cy + s * 0.45);
    g.bezierCurveTo(cx - s * 0.9, cy - s * 0.15, cx - s * 0.35, cy - s * 0.75, cx, cy - s * 0.25);
    g.bezierCurveTo(cx + s * 0.35, cy - s * 0.75, cx + s * 0.9, cy - s * 0.15, cx, cy + s * 0.45);
    g.fill();
  },

  /** «АВІА» з червоно-синіми смугами */
  airmail(g: CanvasRenderingContext2D, r: Rect, texts: StampTexts) {
    g.fillStyle = '#f7f3ea';
    g.fillRect(r.x, r.y, r.w, r.h);
    const band = r.w * 0.16;
    for (const x0 of [r.x, r.x + r.w - band]) {
      g.save();
      g.beginPath();
      g.rect(x0, r.y, band, r.h);
      g.clip();
      for (let k = -6; k < 12; k++) {
        g.fillStyle = k % 2 ? '#2f5d9e' : '#d4573a';
        g.beginPath();
        const y = r.y + k * band * 0.7;
        g.moveTo(x0, y);
        g.lineTo(x0 + band, y - band * 0.6);
        g.lineTo(x0 + band, y - band * 0.6 + band * 0.35);
        g.lineTo(x0, y + band * 0.35);
        g.closePath();
        g.fill();
      }
      g.restore();
    }
    g.fillStyle = '#2f5d9e';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    let size = r.h * 0.42;
    g.font = `800 ${Math.round(size)}px 'Cinzel', 'Literata', Georgia, serif`;
    while (g.measureText(texts.airmail).width > r.w * 0.6 && size > 8) {
      size *= 0.92;
      g.font = `800 ${Math.round(size)}px 'Cinzel', 'Literata', Georgia, serif`;
    }
    g.fillText(texts.airmail, r.x + r.w / 2, r.y + r.h * 0.54);
  },

  /** «КРИХКЕ»: білий келих на червоному */
  glass(g: CanvasRenderingContext2D, r: Rect, texts: StampTexts) {
    g.fillStyle = '#c8433a';
    g.fillRect(r.x, r.y, r.w, r.h);
    g.strokeStyle = 'rgba(255, 245, 235, 0.85)';
    g.lineWidth = Math.max(1.5, r.h * 0.025);
    g.strokeRect(r.x + r.h * 0.06, r.y + r.h * 0.06, r.w - r.h * 0.12, r.h - r.h * 0.12);
    wineGlass(g, r.x + r.w * 0.26, r.y + r.h * 0.2, r.h * 0.62, '#fff6ec');
    g.fillStyle = '#fff6ec';
    fitText(g, texts.fragile, r.x + r.w * 0.64, r.y + r.h * 0.52, r.w * 0.56, r.h * 0.26);
  },

  /** «ОБЕРЕЖНО»: червоний келих із тріщиною */
  cracked(g: CanvasRenderingContext2D, r: Rect, texts: StampTexts) {
    g.fillStyle = '#fbf5ea';
    g.fillRect(r.x, r.y, r.w, r.h);
    g.strokeStyle = '#c8433a';
    g.lineWidth = Math.max(2, r.w * 0.035);
    g.strokeRect(r.x + r.w * 0.05, r.y + r.w * 0.05, r.w - r.w * 0.1, r.h - r.w * 0.1);
    const cx = r.x + r.w / 2;
    const top = r.y + r.h * 0.13;
    const s = r.h * 0.58;
    wineGlass(g, cx, top, s, '#c8433a');
    crack(
      g,
      [
        [cx - s * 0.06, top],
        [cx + s * 0.05, top + s * 0.11],
        [cx - s * 0.04, top + s * 0.2],
        [cx + s * 0.06, top + s * 0.3],
        [cx - s * 0.01, top + s * 0.4],
      ],
      Math.max(1.5, r.w * 0.022),
      '#fbf5ea'
    );
    g.fillStyle = '#c8433a';
    fitText(g, texts.care, cx, r.y + r.h * 0.84, r.w * 0.78, r.h * 0.12);
  },

  /** «ВЕРХ»: дві стрілки над рискою, у рамці */
  up(g: CanvasRenderingContext2D, r: Rect, texts: StampTexts) {
    g.fillStyle = '#fbf5ea';
    g.fillRect(r.x, r.y, r.w, r.h);
    const ink = '#26211c';
    g.strokeStyle = ink;
    g.lineWidth = Math.max(2, r.w * 0.04);
    g.strokeRect(r.x + r.w * 0.07, r.y + r.w * 0.07, r.w - r.w * 0.14, r.h - r.w * 0.14);
    const len = r.h * 0.46;
    for (const dx of [-0.17, 0.17]) upArrow(g, r.x + r.w * (0.5 + dx), r.y + r.h * 0.16, len, ink);
    g.fillStyle = ink;
    g.fillRect(r.x + r.w * 0.2, r.y + r.h * 0.66, r.w * 0.6, Math.max(2, r.h * 0.035));
    fitText(g, texts.up, r.x + r.w / 2, r.y + r.h * 0.82, r.w * 0.72, r.h * 0.12, 800, "'Courier New', monospace");
  },

  /** Берегти від вологи: парасолька під краплями */
  umbrella(g: CanvasRenderingContext2D, r: Rect) {
    g.fillStyle = '#eef5fb';
    g.fillRect(r.x, r.y, r.w, r.h);
    const blue = '#2f5d9e';
    g.strokeStyle = blue;
    g.lineWidth = Math.max(2, r.w * 0.04);
    g.strokeRect(r.x + r.w * 0.07, r.y + r.w * 0.07, r.w - r.w * 0.14, r.h - r.w * 0.14);
    const cx = r.x + r.w / 2;
    const top = r.y + r.h * 0.38;
    const rw = r.w * 0.34;
    // купол із фестонами знизу
    g.fillStyle = blue;
    g.beginPath();
    g.moveTo(cx - rw, top + rw * 0.55);
    g.quadraticCurveTo(cx - rw, top - rw * 0.25, cx, top - rw * 0.3);
    g.quadraticCurveTo(cx + rw, top - rw * 0.25, cx + rw, top + rw * 0.55);
    for (let i = 3; i >= 1; i--) {
      const x0 = cx - rw + (2 * rw * i) / 4;
      g.quadraticCurveTo(x0 + rw / 4, top + rw * 0.3, x0, top + rw * 0.55);
    }
    g.quadraticCurveTo(cx - rw + rw / 4, top + rw * 0.3, cx - rw, top + rw * 0.55);
    g.fill();
    // ручка гачком
    g.strokeStyle = blue;
    g.lineWidth = Math.max(2, r.w * 0.035);
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(cx, top + rw * 0.45);
    g.lineTo(cx, r.y + r.h * 0.78);
    g.arc(cx - r.w * 0.06, r.y + r.h * 0.78, r.w * 0.06, 0, Math.PI);
    g.stroke();
    // краплі
    g.fillStyle = blue;
    for (const [fx, fy] of [
      [0.28, 0.17],
      [0.5, 0.13],
      [0.72, 0.17],
    ]) {
      const x = r.x + r.w * fx;
      const y = r.y + r.h * fy;
      const d = r.w * 0.035;
      g.beginPath();
      g.moveTo(x, y - d * 1.8);
      g.quadraticCurveTo(x + d, y - d * 0.2, x, y + d * 0.8);
      g.quadraticCurveTo(x - d, y - d * 0.2, x, y - d * 1.8);
      g.fill();
    }
  },

  /** Коктейль на бузковому, внизу біла смуга з трьома зірками (у голографічній рамці) */
  cocktail(g: CanvasRenderingContext2D, r: Rect) {
    vertical(g, r, [
      [0, '#d3c4f2'],
      [1, '#b9a6e6'],
    ]);
    // біла смуга з зірками
    const band = r.h * 0.24;
    g.fillStyle = '#fbf8ff';
    g.fillRect(r.x, r.y + r.h - band, r.w, band);
    for (const dx of [-0.25, 0, 0.25]) star(g, r.x + r.w * (0.5 + dx), r.y + r.h - band / 2, band * 0.32, '#f0a23a');
    const cx = r.x + r.w / 2;
    const top = r.y + r.h * 0.14;
    const half = r.w * 0.3;
    const bowl = half * 1.05;
    // напій у чаші
    g.fillStyle = '#f07aa8';
    g.beginPath();
    g.moveTo(cx - half * 0.78, top + bowl * 0.2);
    g.lineTo(cx + half * 0.78, top + bowl * 0.2);
    g.lineTo(cx, top + bowl * 0.97);
    g.closePath();
    g.fill();
    g.fillStyle = 'rgba(255, 255, 255, 0.35)';
    g.beginPath();
    g.moveTo(cx - half * 0.62, top + bowl * 0.24);
    g.lineTo(cx - half * 0.22, top + bowl * 0.24);
    g.lineTo(cx - half * 0.08, top + bowl * 0.7);
    g.closePath();
    g.fill();
    // скло: чаша, ніжка, підставка
    g.strokeStyle = '#ffffff';
    g.lineWidth = Math.max(1.5, r.w * 0.03);
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(cx - half, top);
    g.lineTo(cx + half, top);
    g.lineTo(cx, top + bowl);
    g.closePath();
    g.stroke();
    const stemEnd = r.y + r.h - band - r.h * 0.05;
    g.beginPath();
    g.moveTo(cx, top + bowl);
    g.lineTo(cx, stemEnd);
    g.moveTo(cx - half * 0.5, stemEnd);
    g.lineTo(cx + half * 0.5, stemEnd);
    g.stroke();
    // скибочка лимона на краю й вишенька на шпажці
    g.fillStyle = '#ffd95e';
    g.beginPath();
    g.arc(cx + half * 0.88, top, half * 0.24, Math.PI, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.moveTo(cx - half * 0.05, top + bowl * 0.55);
    g.lineTo(cx + half * 0.62, top - bowl * 0.28);
    g.stroke();
    disk(g, cx + half * 0.18, top + bowl * 0.3, r.w * 0.055, '#e0313f');
    disk(g, cx + half * 0.12, top + bowl * 0.26, r.w * 0.016, 'rgba(255, 255, 255, 0.8)');
  },

  /** «Котопошта»: горизонтальний варіант знака — фіолетова картка, білий кіт-конверт, назва мовою програми */
  kotoposhta(g: CanvasRenderingContext2D, r: Rect, texts: StampTexts, lit: boolean) {
    drawKotoposhtaCard(g, r.x, r.y, r.w, r.h, texts.kotoposhta || KOTOPOSHTA.name, lit ? KOTOPOSHTA.purpleLit : KOTOPOSHTA.purple);
  },

  /** «Овід · Пошта»: синя картка, як звична марка, — розгорнута книжка з пером і назва служби */
  ovidpost(g: CanvasRenderingContext2D, r: Rect, texts: StampTexts) {
    const sky = g.createLinearGradient(0, r.y, 0, r.y + r.h);
    sky.addColorStop(0, '#2f5a7a');
    sky.addColorStop(1, '#1f3d55');
    g.fillStyle = sky;
    g.fillRect(r.x, r.y, r.w, r.h);
    // тонка кремова рамка всередині
    const m = r.h * 0.08;
    g.strokeStyle = 'rgba(243, 231, 204, 0.6)';
    g.lineWidth = Math.max(1.5, r.h * 0.022);
    g.beginPath();
    roundRectPath(g, r.x + m, r.y + m, r.w - m * 2, r.h - m * 2, r.h * 0.07);
    g.stroke();
    // розгорнута книжка
    const cx = r.x + r.w * 0.2;
    const cy = r.y + r.h * 0.54;
    const bw = r.w * 0.1;
    const bh = r.h * 0.34;
    g.fillStyle = '#f3e7cc';
    g.beginPath();
    g.moveTo(cx, cy - bh * 0.3);
    g.quadraticCurveTo(cx - bw * 0.5, cy - bh * 0.55, cx - bw, cy - bh * 0.38);
    g.lineTo(cx - bw, cy + bh * 0.42);
    g.quadraticCurveTo(cx - bw * 0.5, cy + bh * 0.24, cx, cy + bh * 0.5);
    g.quadraticCurveTo(cx + bw * 0.5, cy + bh * 0.24, cx + bw, cy + bh * 0.42);
    g.lineTo(cx + bw, cy - bh * 0.38);
    g.quadraticCurveTo(cx + bw * 0.5, cy - bh * 0.55, cx, cy - bh * 0.3);
    g.fill();
    g.strokeStyle = 'rgba(80, 60, 30, 0.55)';
    g.lineWidth = Math.max(1, r.h * 0.012);
    g.beginPath();
    g.moveTo(cx, cy - bh * 0.3);
    g.lineTo(cx, cy + bh * 0.5);
    g.stroke();
    // перо над книжкою
    g.strokeStyle = '#d9b46a';
    g.lineWidth = Math.max(1.5, r.h * 0.03);
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(cx + bw * 0.25, cy - bh * 0.35);
    g.quadraticCurveTo(cx + bw * 0.7, cy - bh * 0.95, cx + bw * 1.2, cy - bh * 1.15);
    g.stroke();
    // назва служби
    g.fillStyle = '#f3e7cc';
    fitText(g, texts.post, r.x + r.w * 0.63, r.y + r.h * 0.5, r.w * 0.56, r.h * 0.2, 700, "'Cinzel', 'Literata', Georgia, serif");
    // золота риска під назвою
    g.strokeStyle = 'rgba(217, 180, 106, 0.85)';
    g.lineWidth = Math.max(1, r.h * 0.016);
    g.beginPath();
    g.moveTo(r.x + r.w * 0.45, r.y + r.h * 0.68);
    g.lineTo(r.x + r.w * 0.81, r.y + r.h * 0.68);
    g.stroke();
  },

  /** Берегти від сонця: сонце в червоному колі з рискою */
  shade(g: CanvasRenderingContext2D, r: Rect) {
    g.fillStyle = '#fbf5ea';
    g.fillRect(r.x, r.y, r.w, r.h);
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    const R = Math.min(r.w, r.h) * 0.4;
    // сонце з променями
    g.strokeStyle = '#ee9a2a';
    g.lineCap = 'round';
    g.lineWidth = Math.max(2, R * 0.09);
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * R * 0.48, cy + Math.sin(a) * R * 0.48);
      g.lineTo(cx + Math.cos(a) * R * 0.72, cy + Math.sin(a) * R * 0.72);
      g.stroke();
    }
    disk(g, cx, cy, R * 0.36, '#f6b93b');
    // заборонено
    g.strokeStyle = '#c8433a';
    g.lineWidth = Math.max(3, R * 0.14);
    g.beginPath();
    g.arc(cx, cy, R * 0.86, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.moveTo(cx - R * 0.6, cy - R * 0.6);
    g.lineTo(cx + R * 0.6, cy + R * 0.6);
    g.stroke();
  },

  /** Не кантувати: коробка, над нею стрілка перевертання, перекреслена */
  notip(g: CanvasRenderingContext2D, r: Rect) {
    g.fillStyle = '#fbf5ea';
    g.fillRect(r.x, r.y, r.w, r.h);
    const ink = '#26211c';
    const cx = r.x + r.w / 2;
    const s = Math.min(r.w, r.h);
    // коробка
    g.fillStyle = '#c89660';
    g.strokeStyle = ink;
    g.lineWidth = Math.max(2, s * 0.035);
    g.beginPath();
    g.rect(cx - s * 0.2, r.y + r.h * 0.5, s * 0.4, s * 0.34);
    g.fill();
    g.stroke();
    g.beginPath();
    g.moveTo(cx - s * 0.2, r.y + r.h * 0.5 + s * 0.1);
    g.lineTo(cx + s * 0.2, r.y + r.h * 0.5 + s * 0.1);
    g.stroke();
    // стрілка перевертання
    const ay = r.y + r.h * 0.36;
    g.beginPath();
    g.arc(cx, ay + s * 0.12, s * 0.27, Math.PI * 1.12, Math.PI * 1.88);
    g.stroke();
    const tipX = cx + Math.cos(Math.PI * 1.88) * s * 0.27;
    const tipY = ay + s * 0.12 + Math.sin(Math.PI * 1.88) * s * 0.27;
    g.fillStyle = ink;
    g.beginPath();
    g.moveTo(tipX + s * 0.06, tipY + s * 0.02);
    g.lineTo(tipX - s * 0.05, tipY - s * 0.06);
    g.lineTo(tipX - s * 0.04, tipY + s * 0.07);
    g.closePath();
    g.fill();
    // перекреслено
    g.strokeStyle = '#c8433a';
    g.lineWidth = Math.max(3, s * 0.06);
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(cx - s * 0.2, ay - s * 0.16);
    g.lineTo(cx + s * 0.2, ay + s * 0.12);
    g.moveTo(cx + s * 0.2, ay - s * 0.16);
    g.lineTo(cx - s * 0.2, ay + s * 0.12);
    g.stroke();
  },

  /** «Важке»: картонна коробка зі скотчем, на ній чавунна гиря «кг», збоку червона бирка (вирізано по обрису) */
  heavy(g: CanvasRenderingContext2D, r: Rect, texts: StampTexts) {
    const x = r.x;
    const y = r.y;
    const w = r.w;
    const h = r.h;
    // коробка: перед, верх і бік (трохи збоку)
    const fx = x + w * 0.1;
    const fy = y + h * 0.52;
    const fw = w * 0.6;
    const fh = h * 0.42;
    const dx = w * 0.18;
    const dy = h * 0.12;
    g.fillStyle = '#d9ad74';
    g.beginPath();
    g.moveTo(fx, fy);
    g.lineTo(fx + dx, fy - dy);
    g.lineTo(fx + fw + dx, fy - dy);
    g.lineTo(fx + fw, fy);
    g.closePath();
    g.fill();
    g.fillStyle = '#c89660';
    g.fillRect(fx, fy, fw, fh);
    g.fillStyle = '#a97a47';
    g.beginPath();
    g.moveTo(fx + fw, fy);
    g.lineTo(fx + fw + dx, fy - dy);
    g.lineTo(fx + fw + dx, fy - dy + fh);
    g.lineTo(fx + fw, fy + fh);
    g.closePath();
    g.fill();
    // скотч уздовж верху й донизу по переду
    g.fillStyle = 'rgba(240, 214, 160, 0.95)';
    g.beginPath();
    g.moveTo(fx + fw * 0.42, fy);
    g.lineTo(fx + fw * 0.42 + dx, fy - dy);
    g.lineTo(fx + fw * 0.58 + dx, fy - dy);
    g.lineTo(fx + fw * 0.58, fy);
    g.closePath();
    g.fill();
    g.fillRect(fx + fw * 0.42, fy, fw * 0.16, fh * 0.42);
    // прогнулася під вагою: ледь темніші ребра
    g.strokeStyle = 'rgba(110, 74, 40, 0.55)';
    g.lineWidth = Math.max(1, w * 0.012);
    g.beginPath();
    g.moveTo(fx, fy);
    g.quadraticCurveTo(fx + fw / 2, fy + h * 0.025, fx + fw, fy);
    g.stroke();
    // гиря
    const gx = x + w * 0.44;
    const gy = y + h * 0.12;
    const gw = w * 0.4;
    const gh = h * 0.34;
    g.strokeStyle = '#6b7079';
    g.lineWidth = Math.max(2, w * 0.035);
    g.beginPath();
    g.arc(gx, gy + gh * 0.18, gw * 0.2, Math.PI * 1.05, Math.PI * 1.95);
    g.stroke();
    const metal = g.createLinearGradient(gx - gw / 2, 0, gx + gw / 2, 0);
    metal.addColorStop(0, '#7e858f');
    metal.addColorStop(0.45, '#aab1ba');
    metal.addColorStop(1, '#646a73');
    g.fillStyle = metal;
    g.beginPath();
    g.moveTo(gx - gw * 0.3, gy + gh * 0.16);
    g.lineTo(gx + gw * 0.3, gy + gh * 0.16);
    g.quadraticCurveTo(gx + gw * 0.52, gy + gh * 0.2, gx + gw * 0.5, gy + gh);
    g.lineTo(gx - gw * 0.5, gy + gh);
    g.quadraticCurveTo(gx - gw * 0.52, gy + gh * 0.2, gx - gw * 0.3, gy + gh * 0.16);
    g.closePath();
    g.fill();
    g.fillStyle = '#f4f6f8';
    fitText(g, texts.kg, gx, gy + gh * 0.6, gw * 0.62, gh * 0.42, 800);
    // червона бирка на шворці
    g.strokeStyle = 'rgba(90, 60, 30, 0.8)';
    g.lineWidth = Math.max(1, w * 0.01);
    g.beginPath();
    g.moveTo(fx + fw + dx * 0.6, fy - dy * 0.4);
    g.quadraticCurveTo(x + w * 0.95, fy - dy * 0.1, x + w * 0.9, fy + fh * 0.25);
    g.stroke();
    g.fillStyle = '#d9483b';
    g.save();
    g.translate(x + w * 0.9, fy + fh * 0.42);
    g.rotate(-0.25);
    g.beginPath();
    g.moveTo(-w * 0.05, -h * 0.08);
    g.lineTo(w * 0.05, -h * 0.08);
    g.lineTo(w * 0.05, h * 0.08);
    g.lineTo(-w * 0.05, h * 0.08);
    g.closePath();
    g.fill();
    disk(g, 0, -h * 0.05, w * 0.012, '#fbf5ea');
    g.restore();
  },
};

/* ───────────────────────────── каталог ───────────────────────────── */

const def = (id: string, sheet: StampSheetId, shape: StampShape, size: readonly [number, number], draw: StampDef['draw']): StampDef => ({
  id,
  sheet,
  shape,
  size,
  draw,
});

/** Звична марка — та сама, що ліпилась завжди (книжка з пером) */
export const DEFAULT_STAMP_ID = 'book';

export const STAMPS: readonly StampDef[] = [
  // куди відправляємо
  def('isle', 'travel', 'arch', [0.2, 0.26], scenes.isle),
  def('lighthouse', 'travel', 'bell', [0.2, 0.26], scenes.lighthouse),
  def('night', 'travel', 'circle', [0.23, 0.23], scenes.night),
  def('sunset', 'travel', 'hex', [0.26, 0.22], scenes.sunset),
  def('beach', 'travel', 'oval', [0.24, 0.27], scenes.beach),
  // хто доставляє: фірмові наліпки служб доставки
  def('kotoposhta', 'service', 'card', [0.3, 0.15], scenes.kotoposhta),
  def('ovidpost', 'service', 'card', [0.3, 0.15], scenes.ovidpost),
  // оплата за вагою: кожна марка «Моря» й «Саду» — 1 кг (звичну марку малює parcelArt.makeStampCanvas, як і досі)
  def(DEFAULT_STAMP_ID, 'sea', 'perf', [0.19, 0.233], () => undefined),
  def('sail', 'sea', 'perf', [0.2, 0.18], scenes.sail),
  def('fish3', 'sea', 'arch', [0.16, 0.24], scenes.fish3),
  def('goldfish', 'sea', 'perf', [0.22, 0.17], scenes.goldfish),
  def('sun', 'sea', 'perf', [0.2, 0.2], scenes.sun),
  def('sprig', 'garden', 'perf', [0.17, 0.22], scenes.sprig),
  def('tulip', 'garden', 'diamond', [0.24, 0.24], scenes.tulip),
  def('daisy', 'garden', 'ellipse', [0.24, 0.18], scenes.daisy),
  def('cats3', 'garden', 'wide', [0.3, 0.15], scenes.cats3),
  def('heart', 'garden', 'plaster', [0.28, 0.11], scenes.heart),
  // особливі штампи: як із посилкою поводитись
  def('glass', 'special', 'label', [0.24, 0.17], scenes.glass),
  def('cracked', 'special', 'label', [0.2, 0.23], scenes.cracked),
  def('umbrella', 'special', 'label', [0.18, 0.2], scenes.umbrella),
  def('heavy', 'special', 'diecut', [0.24, 0.23], scenes.heavy),
  def('up', 'special', 'label', [0.17, 0.22], scenes.up),
  def('shade', 'special', 'label', [0.19, 0.2], scenes.shade),
  def('notip', 'special', 'label', [0.19, 0.2], scenes.notip),
  def('airmail', 'special', 'wide', [0.28, 0.12], scenes.airmail),
  def('cocktail', 'special', 'holo', [0.2, 0.24], scenes.cocktail),
];

export const STAMP_SHEETS: readonly StampSheet[] = [
  { id: 'travel', color: '#e9c46a', cover: 'isle' },
  { id: 'service', color: '#9a88d8', cover: 'kotoposhta' },
  { id: 'sea', color: '#7fbfb4', cover: 'sail' },
  { id: 'garden', color: '#a7c97f', cover: 'sprig' },
  { id: 'special', color: '#d9655a', cover: 'glass' },
];

/** Аркуші, марки яких оплачують вагу (кожна — 1 кг) */
export const POSTAGE_SHEETS: readonly StampSheetId[] = ['sea', 'garden'];
/** Аркуш, марка якого каже, куди посилка */
export const DESTINATION_SHEET: StampSheetId = 'travel';
/** Аркуш, наліпка з якого каже, хто посилку доставляє */
export const SERVICE_SHEET: StampSheetId = 'service';
/** Аркуші, з яких на коробці буває лише одна марка: куди і хто доставляє */
export const ONE_PER_BOX: readonly StampSheetId[] = [DESTINATION_SHEET, SERVICE_SHEET];

const byId = new Map(STAMPS.map((s) => [s.id, s]));

export function stampById(id: string): StampDef | undefined {
  return byId.get(id);
}

/** Марка оплачує 1 кг («Море», «Сад») */
export function isPostage(id: string): boolean {
  const s = stampById(id);
  return !!s && POSTAGE_SHEETS.includes(s.sheet);
}

/** Марка каже, куди посилка («Подорожі») */
export function isDestination(id: string): boolean {
  return stampById(id)?.sheet === DESTINATION_SHEET;
}

/** Наліпка каже, хто доставляє («Доставка») */
export function isService(id: string): boolean {
  return stampById(id)?.sheet === SERVICE_SHEET;
}

/** Аркуш «одна на коробку», з якого ця марка (інакше null) */
export function onePerBoxSheet(id: string): StampSheetId | null {
  const sheet = stampById(id)?.sheet;
  return sheet && ONE_PER_BOX.includes(sheet) ? sheet : null;
}

/** Марки аркуша в тому порядку, як лежать в альбомі */
export function stampsOfSheet(sheet: StampSheetId): StampDef[] {
  return STAMPS.filter((s) => s.sheet === sheet);
}

/* ───────────────────────────── малюнок марки ───────────────────────────── */

/** Відступ малюнка від краю форми (частка меншої сторони): у зубчастих — ширше поле паперу */
function insetOf(shape: StampShape): number {
  if (shape === 'perf' || shape === 'wide') return 0.1;
  if (shape === 'oval') return 0.14;
  if (shape === 'plaster' || shape === 'card') return 0;
  if (shape === 'label') return 0.045;
  if (shape === 'holo') return 0.09;
  return 0.075;
}

const cache = new Map<string, HTMLCanvasElement>();

/**
 * Те саме, що drawStamp, але кожну марку малюємо раз. lit — малюнок для коробки (фірмові кольори під світло сцени);
 * альбом бере звичайний.
 */
export function stampCanvas(id: string, texts: StampTexts, lit = false): HTMLCanvasElement {
  const key = `${id}|${lit ? 1 : 0}|${texts.post}|${texts.value}|${texts.airmail}|${texts.fragile}|${texts.up}|${texts.care}|${texts.kg}|${texts.kotoposhta}`;
  let c = cache.get(key);
  if (!c) {
    c = drawStamp(id, texts, STAMP_PX, lit);
    cache.set(key, c);
  }
  return c;
}

/**
 * Полотно з маркою id (розмір — за її розміром на коробці, STAMP_PX на одиницю). Невідома марка — звична.
 * Без 2D-контексту (тести) — порожнє полотно потрібного розміру.
 */
export function drawStamp(id: string, texts: StampTexts, px = STAMP_PX, lit = false): HTMLCanvasElement {
  const d = stampById(id) ?? stampById(DEFAULT_STAMP_ID)!;
  const dense = d.shape === 'card' ? CARD_PX_SCALE : 1;
  const W = Math.round(d.size[0] * px * dense);
  const H = Math.round(d.size[1] * px * dense);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  if (!g) return c;
  if (d.id === DEFAULT_STAMP_ID) return makeStampCanvas(texts.post, texts.value);
  if (d.shape === 'diecut') {
    // наліпка, вирізана по обрису малюнка: білий край іде за ним, а не за прямокутником
    const border = Math.max(3, Math.round(Math.min(W, H) * 0.05));
    const inner: Rect = { x: border + 3, y: border + 3, w: W - (border + 3) * 2, h: H - (border + 3) * 2 };
    dieCut(g, W, H, border, (cg) => d.draw(cg, inner, texts, lit));
    return c;
  }
  const perforated = d.shape === 'perf' || d.shape === 'wide';
  // вирізані наліпки — з полем, щоб край не впирався в край полотна
  const pad = perforated ? 0 : Math.round(Math.min(W, H) * 0.02);
  const ow = W - pad * 2;
  const oh = H - pad * 2;
  // папір (у пластиря — сам пластир)
  shapePath(g, d.shape, pad, pad, ow, oh);
  g.fillStyle = d.shape === 'plaster' ? '#e8b892' : d.shape === 'holo' ? holoGradient(g, pad, pad, ow, oh) : PAPER;
  g.fill();
  if (d.shape === 'holo') {
    // голографічний обідок, усередині — білий кант
    const ring = Math.round(Math.min(ow, oh) * 0.045);
    shapePath(g, 'holo', pad + ring, pad + ring, ow - ring * 2, oh - ring * 2);
    g.fillStyle = PAPER;
    g.fill();
  }
  if (perforated) perforate(g, W, H);
  const m = Math.round(Math.min(ow, oh) * insetOf(d.shape));
  if (d.shape === 'oval') {
    const ring = Math.round(Math.min(ow, oh) * 0.03);
    airmailRing(g, pad + ring, pad + ring, ow - ring * 2, oh - ring * 2);
  }
  const inner: Rect = { x: pad + m, y: pad + m, w: ow - m * 2, h: oh - m * 2 };
  g.save();
  shapePath(g, d.shape, inner.x, inner.y, inner.w, inner.h);
  g.clip();
  d.draw(g, inner, texts, lit);
  // фірмова наліпка — чистий друк, без зерна
  if (d.shape !== 'card') grain(g, inner, d.id);
  g.restore();
  // тонка тінь краю поля (друкований малюнок трохи «вдавлений»)
  if (m > 0) {
    shapePath(g, d.shape, inner.x, inner.y, inner.w, inner.h);
    g.strokeStyle = 'rgba(60, 44, 24, 0.22)';
    g.lineWidth = Math.max(1, Math.min(W, H) * 0.006);
    g.stroke();
  }
  // голограма відблискує навскіс
  if (d.shape === 'holo') {
    g.save();
    shapePath(g, 'holo', pad, pad, ow, oh);
    g.clip();
    const sheen = g.createLinearGradient(pad, pad, pad + ow, pad + oh);
    sheen.addColorStop(0.3, 'rgba(255, 255, 255, 0)');
    sheen.addColorStop(0.46, 'rgba(255, 255, 255, 0.24)');
    sheen.addColorStop(0.52, 'rgba(255, 255, 255, 0.06)');
    sheen.addColorStop(0.6, 'rgba(255, 255, 255, 0.18)');
    sheen.addColorStop(0.74, 'rgba(255, 255, 255, 0)');
    g.fillStyle = sheen;
    g.fillRect(pad, pad, ow, oh);
    g.restore();
  }
  // край вирізаної наліпки (фірмова — без канта)
  if (!perforated && d.shape !== 'card') {
    shapePath(g, d.shape, pad, pad, ow, oh);
    g.strokeStyle = d.shape === 'plaster' ? 'rgba(150, 96, 60, 0.45)' : 'rgba(120, 104, 80, 0.35)';
    g.lineWidth = Math.max(1, Math.min(W, H) * 0.008);
    g.stroke();
  }
  return c;
}
