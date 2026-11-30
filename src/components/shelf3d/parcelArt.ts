/**
 * Малюнки для посилки (canvas → текстури): картон, друк на боці коробки, поштова марка, штемпель і ярлик «Кому».
 * Усе намальоване, без файлів; шрифти — ті, що вже є в програмі (Literata, друкарський Courier).
 */

const CARDBOARD = '#b98b5a';
const CARDBOARD_DARK = '#9a6f43';
const INK = 'rgba(58, 36, 20, 0.78)';

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

/** Детермінований «шум» для волокон картону */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 10000) / 10000;
  };
}

/** Гофрований картон: тепла основа, волокна, ледь помітні смуги гофри, темніші краї */
export function makeCardboardCanvas(w = 512, h = 256, seed = 7, inside = false): HTMLCanvasElement {
  const [c, g] = canvas(w, h);
  g.fillStyle = inside ? '#c99d6c' : CARDBOARD;
  g.fillRect(0, 0, w, h);
  const r = rng(seed);
  // смуги гофри
  for (let x = 0; x < w; x += 9) {
    g.fillStyle = `rgba(80, 50, 20, ${0.025 + r() * 0.02})`;
    g.fillRect(x, 0, 4, h);
  }
  // волокна
  for (let i = 0; i < (w * h) / 220; i++) {
    const x = r() * w;
    const y = r() * h;
    g.strokeStyle = r() > 0.5 ? 'rgba(70, 42, 18, 0.10)' : 'rgba(255, 236, 205, 0.10)';
    g.lineWidth = 0.6 + r();
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + (r() - 0.5) * 10, y + (r() - 0.5) * 4);
    g.stroke();
  }
  // краї темніші (тінь від загину)
  const edge = g.createLinearGradient(0, 0, 0, h);
  edge.addColorStop(0, 'rgba(60, 36, 14, 0.22)');
  edge.addColorStop(0.08, 'rgba(60, 36, 14, 0)');
  edge.addColorStop(0.92, 'rgba(60, 36, 14, 0)');
  edge.addColorStop(1, 'rgba(60, 36, 14, 0.22)');
  g.fillStyle = edge;
  g.fillRect(0, 0, w, h);
  return c;
}

/**
 * Бік коробки з друком: «OVID», «КНИЖКИ · ОБЕРЕЖНО» і стрілки «верх». Друк — у смузі 2:1 посередині боку: на високих
 * коробках (більші розміри посилки) картон просто вищий, а напис не розтягується.
 */
export function makeBoxPrintCanvas(brand: string, fragile: string, w = 512, h = 256): HTMLCanvasElement {
  const c = makeCardboardCanvas(w, h, 11);
  const g = c.getContext('2d')!;
  const bh = Math.min(h, w / 2);
  const y0 = (h - bh) / 2;
  g.fillStyle = INK;
  g.strokeStyle = INK;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `700 ${Math.round(bh * 0.26)}px 'Cinzel', 'Literata', Georgia, serif`;
  g.fillText(brand, w * 0.36, y0 + bh * 0.42);
  g.font = `600 ${Math.round(bh * 0.085)}px 'Courier New', monospace`;
  g.fillText(fragile, w * 0.36, y0 + bh * 0.7);
  // стрілки «верх» у рамці
  const bx = w * 0.78;
  const by = y0 + bh * 0.5;
  g.lineWidth = Math.max(2, bh * 0.018);
  g.strokeRect(bx - bh * 0.2, by - bh * 0.26, bh * 0.4, bh * 0.52);
  for (const dx of [-bh * 0.075, bh * 0.075]) {
    g.beginPath();
    g.moveTo(bx + dx, by + bh * 0.16);
    g.lineTo(bx + dx, by - bh * 0.12);
    g.stroke();
    g.beginPath();
    g.moveTo(bx + dx - bh * 0.05, by - bh * 0.06);
    g.lineTo(bx + dx, by - bh * 0.15);
    g.lineTo(bx + dx + bh * 0.05, by - bh * 0.06);
    g.stroke();
  }
  return c;
}

/** Поштова марка: зубчасті краї, рамка, книжка з пером і підпис */
export function makeStampCanvas(post: string, value: string, w = 220, h = 270): HTMLCanvasElement {
  const [c, g] = canvas(w, h);
  // зубці: білий папір із півколами по краю
  const tooth = 9;
  g.fillStyle = '#fbf7ee';
  g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = 'destination-out';
  for (let x = tooth; x < w; x += tooth * 2) {
    g.beginPath();
    g.arc(x, 0, tooth * 0.55, 0, Math.PI * 2);
    g.arc(x, h, tooth * 0.55, 0, Math.PI * 2);
    g.fill();
  }
  for (let y = tooth; y < h; y += tooth * 2) {
    g.beginPath();
    g.arc(0, y, tooth * 0.55, 0, Math.PI * 2);
    g.arc(w, y, tooth * 0.55, 0, Math.PI * 2);
    g.fill();
  }
  g.globalCompositeOperation = 'source-over';
  // поле марки
  const m = 18;
  const fw = w - m * 2;
  const fh = h - m * 2;
  const sky = g.createLinearGradient(0, m, 0, m + fh);
  sky.addColorStop(0, '#2f5a7a');
  sky.addColorStop(1, '#1f3d55');
  g.fillStyle = sky;
  g.fillRect(m, m, fw, fh);
  // розгорнута книжка
  const cx = w / 2;
  const cy = m + fh * 0.48;
  const bw = fw * 0.36;
  g.fillStyle = '#f3e7cc';
  g.beginPath();
  g.moveTo(cx, cy - fh * 0.08);
  g.quadraticCurveTo(cx - bw * 0.5, cy - fh * 0.16, cx - bw, cy - fh * 0.1);
  g.lineTo(cx - bw, cy + fh * 0.12);
  g.quadraticCurveTo(cx - bw * 0.5, cy + fh * 0.06, cx, cy + fh * 0.14);
  g.quadraticCurveTo(cx + bw * 0.5, cy + fh * 0.06, cx + bw, cy + fh * 0.12);
  g.lineTo(cx + bw, cy - fh * 0.1);
  g.quadraticCurveTo(cx + bw * 0.5, cy - fh * 0.16, cx, cy - fh * 0.08);
  g.fill();
  g.strokeStyle = 'rgba(80, 60, 30, 0.55)';
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(cx, cy - fh * 0.08);
  g.lineTo(cx, cy + fh * 0.14);
  g.stroke();
  // рядки тексту на сторінках
  g.strokeStyle = 'rgba(80, 60, 30, 0.35)';
  for (let i = 0; i < 4; i++) {
    const y = cy - fh * 0.05 + i * fh * 0.04;
    g.beginPath();
    g.moveTo(cx - bw * 0.82, y);
    g.lineTo(cx - bw * 0.14, y + 1);
    g.moveTo(cx + bw * 0.14, y + 1);
    g.lineTo(cx + bw * 0.82, y);
    g.stroke();
  }
  // перо
  g.strokeStyle = '#d9b46a';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(cx + bw * 0.2, cy - fh * 0.12);
  g.quadraticCurveTo(cx + bw * 0.6, cy - fh * 0.32, cx + bw * 0.95, cy - fh * 0.4);
  g.stroke();
  // підписи
  g.fillStyle = '#f3e7cc';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `700 ${Math.round(fh * 0.085)}px 'Cinzel', 'Literata', Georgia, serif`;
  g.fillText(post, cx, m + fh * 0.13);
  g.font = `700 ${Math.round(fh * 0.11)}px 'Literata', Georgia, serif`;
  g.fillText(value, cx, m + fh * 0.84);
  return c;
}

/** Штемпель: коло з написом і хвилясті лінії гашення */
export function makePostmarkCanvas(post: string, date: string, size = 256): HTMLCanvasElement {
  const [c, g] = canvas(size * 1.8, size);
  const ink = 'rgba(40, 42, 70, 0.72)';
  g.strokeStyle = ink;
  g.fillStyle = ink;
  const r = size * 0.4;
  const cx = size * 0.5;
  const cy = size * 0.5;
  g.lineWidth = size * 0.025;
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.arc(cx, cy, r * 0.72, 0, Math.PI * 2);
  g.stroke();
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `700 ${Math.round(size * 0.1)}px 'Courier New', monospace`;
  g.fillText(date, cx, cy);
  // напис по колу
  g.font = `700 ${Math.round(size * 0.075)}px 'Courier New', monospace`;
  const text = ` ${post} · ${post} ·`;
  const step = (Math.PI * 2) / text.length;
  for (let i = 0; i < text.length; i++) {
    const a = -Math.PI / 2 + i * step;
    g.save();
    g.translate(cx + Math.cos(a) * r * 0.86, cy + Math.sin(a) * r * 0.86);
    g.rotate(a + Math.PI / 2);
    g.fillText(text[i], 0, 0);
    g.restore();
  }
  // хвилі гашення праворуч
  g.lineWidth = size * 0.022;
  for (let k = 0; k < 4; k++) {
    const y = size * (0.26 + k * 0.16);
    g.beginPath();
    for (let x = size * 0.92; x < size * 1.78; x += 4) {
      const yy = y + Math.sin((x / size) * Math.PI * 5) * size * 0.035;
      if (x === size * 0.92) g.moveTo(x, yy);
      else g.lineTo(x, yy);
    }
    g.stroke();
  }
  return c;
}

/** Ярлик «Кому»: папірець із лінійкою, друкарське «КОМУ» і ім'я «від руки» (Literata курсив) */
export function drawAddressLabel(target: HTMLCanvasElement, toLabel: string, name: string): void {
  const w = target.width;
  const h = target.height;
  const g = target.getContext('2d')!;
  g.clearRect(0, 0, w, h);
  g.fillStyle = '#fbf8f0';
  g.fillRect(0, 0, w, h);
  // лінії ярлика
  g.strokeStyle = 'rgba(94, 118, 169, 0.35)';
  g.lineWidth = 2;
  for (const f of [0.62, 0.86]) {
    g.beginPath();
    g.moveTo(w * 0.05, h * f);
    g.lineTo(w * 0.95, h * f);
    g.stroke();
  }
  // червона рамка
  g.strokeStyle = 'rgba(176, 72, 52, 0.55)';
  g.lineWidth = 3;
  g.strokeRect(6, 6, w - 12, h - 12);
  g.fillStyle = '#5b5240';
  g.textBaseline = 'alphabetic';
  g.font = `700 ${Math.round(h * 0.13)}px 'Courier New', monospace`;
  g.fillText(toLabel, w * 0.06, h * 0.3);
  // ім'я: стискаємо, якщо довге
  let size = h * 0.34;
  g.font = `italic 600 ${Math.round(size)}px 'Literata', Georgia, serif`;
  while (name && g.measureText(name).width > w * 0.88 && size > h * 0.14) {
    size *= 0.92;
    g.font = `italic 600 ${Math.round(size)}px 'Literata', Georgia, serif`;
  }
  g.fillStyle = '#23396b';
  g.fillText(name, w * 0.06, h * 0.6);
}

/** «Котопошта»: назва й фірмові кольори знака */
export const KOTOPOSHTA = {
  name: 'котопошта',
  purple: '#5b2bd9',
  /**
   * Той самий фіолетовий для коробки: сцена світить на передню стінку й тонує (ACES), тож справжній #5b2bd9 там
   * вибілюється до бузкового (145, 70, 224). Цей темніший під тим самим світлом стає саме #5b2bd9 (підібрано за
   * виміряними пікселями на 1440p, тема «горіх»).
   */
  purpleLit: '#3612fa',
  ink: '#1e1240',
  lilac: '#f0ebfc',
  pink: '#ffa0c5',
} as const;

/**
 * Знак «котопошти» — кіт-конверт: тіло з вухами (гострі кути вгорі, між ними пласке тім'я), клапан конверта, очі, що
 * дивляться вгору-праворуч, рожевий ніс і вуса. x, y — лівий верхній кут, s — ширина (висота — 0.822 s).
 * body — колір тіла; ink — клапан, вуса й очі (зіниці — кольору тіла).
 */
export function drawCatEnvelope(g: CanvasRenderingContext2D, x: number, y: number, s: number, body: string, ink: string): void {
  const P = (u: number, v: number): [number, number] => [x + u * s, y + v * s];
  g.save();
  g.beginPath();
  g.moveTo(...P(0, 0.4));
  g.arcTo(...P(0, -0.035), ...P(0.338, 0.195), 0.05 * s);
  g.arcTo(...P(0.338, 0.195), ...P(0.662, 0.195), 0.012 * s);
  g.arcTo(...P(0.662, 0.195), ...P(1, -0.035), 0.012 * s);
  g.arcTo(...P(1, -0.035), ...P(1, 0.4), 0.05 * s);
  g.arcTo(...P(1, 0.822), ...P(0, 0.822), 0.11 * s);
  g.arcTo(...P(0, 0.822), ...P(0, 0.4), 0.11 * s);
  g.closePath();
  g.fillStyle = body;
  g.fill();
  // клапан і вуса не виходять за тіло
  g.clip();
  g.strokeStyle = ink;
  g.lineWidth = 0.026 * s;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(...P(0.009, 0.25));
  g.arcTo(...P(0.5, 0.64), ...P(0.991, 0.25), 0.11 * s);
  g.lineTo(...P(0.991, 0.25));
  g.stroke();
  const whiskers: [number, number, number, number][] = [
    [0.077, 0.542, 0.254, 0.59],
    [0.077, 0.673, 0.254, 0.66],
  ];
  for (const [u0, v0, u1, v1] of whiskers) {
    for (const mirror of [false, true]) {
      g.beginPath();
      g.moveTo(...P(mirror ? 1 - u0 : u0, v0));
      g.lineTo(...P(mirror ? 1 - u1 : u1, v1));
      g.stroke();
    }
  }
  for (const u of [0.315, 0.685]) {
    const [ex, ey] = P(u, 0.332);
    g.fillStyle = ink;
    g.beginPath();
    g.ellipse(ex, ey, 0.046 * s, 0.06 * s, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = body;
    g.beginPath();
    g.arc(ex + 0.0138 * s, ey - 0.0248 * s, 0.0138 * s, 0, Math.PI * 2);
    g.fill();
  }
  // ніс: рожевий трикутник вершиною вниз, кути заокруглені
  g.fillStyle = KOTOPOSHTA.pink;
  g.beginPath();
  g.moveTo(...P(0.5, 0.4596));
  g.arcTo(...P(0.559, 0.4596), ...P(0.5, 0.518), 0.012 * s);
  g.arcTo(...P(0.5, 0.518), ...P(0.441, 0.4596), 0.012 * s);
  g.arcTo(...P(0.441, 0.4596), ...P(0.5, 0.4596), 0.012 * s);
  g.closePath();
  g.fill();
  g.restore();
}

/**
 * Картка «котопошти» — горизонтальний варіант знака: фіолетове поле, білий кіт-конверт і біла назва, у прямокутнику
 * (x, y, w, h) пропорцій 2 : 1. Обрис (заокруглені кути) задає той, хто малює (форма наліпки). name — назва мовою
 * програми («котопошта», англійською «catpost»): літери того самого розміру, що й у знаку; довша — стискається.
 */
export function drawKotoposhtaCard(
  g: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  w: number,
  h: number,
  name: string = KOTOPOSHTA.name,
  purple: string = KOTOPOSHTA.purple
): void {
  g.save();
  g.fillStyle = purple;
  g.fillRect(x0, y0, w, h);
  // назва: найважчий шрифт; обведення того ж кольору трохи округлює кути; розмір і рядок — як у знаку
  const font = (px: number) => `900 ${px.toFixed(1)}px 'Segoe UI', 'Arial Black', 'Helvetica Neue', Arial, sans-serif`;
  const edge = (px: number) => px * 0.05;
  // розмір літер — за знаком: «котопошта» займає 0.535 ширини картки
  let px = h * 0.22;
  g.font = font(px);
  px *= (w * 0.535) / (g.measureText(KOTOPOSHTA.name).width + edge(px));
  g.font = font(px);
  const room = w * 0.56;
  const wide = g.measureText(name).width + edge(px);
  if (wide > room) {
    px *= room / wide;
    g.font = font(px);
  }
  // кіт і назва — однією групою посередині картки (у знаку «котопошта» група й так посередині; коротша назва не
  // лишає порожнього хвоста праворуч)
  const icon = w * 0.2437;
  const gap = w * 0.0563;
  const textW = g.measureText(name).width + edge(px);
  const left = x0 + (w - (icon + gap + textW)) / 2;
  drawCatEnvelope(g, left, y0 + h * 0.307, icon, '#ffffff', purple);
  g.fillStyle = '#ffffff';
  g.strokeStyle = '#ffffff';
  g.lineWidth = edge(px);
  g.lineJoin = 'round';
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  const x = left + icon + gap + edge(px) / 2;
  const baseline = y0 + h * 0.5726;
  g.fillText(name, x, baseline);
  g.strokeText(name, x, baseline);
  g.restore();
}

export const PARCEL_COLORS = { cardboard: CARDBOARD, cardboardDark: CARDBOARD_DARK, tape: '#d8b57c' };
