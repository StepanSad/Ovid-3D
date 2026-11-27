// Canvas-generated stand-in artwork for books that have no spine/cover image
// (or while the real image is still loading).

export function stringToColor(str: string): string {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash);
  }
  const c = (hash & 0x00ffffff).toString(16).toUpperCase();
  return '#' + '00000'.substring(0, 6 - c.length) + c;
}

function shade(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, Math.max(0, ((n >> 16) & 0xff) + amount));
  const g = Math.min(255, Math.max(0, ((n >> 8) & 0xff) + amount));
  const b = Math.min(255, Math.max(0, (n & 0xff) + amount));
  return `rgb(${r}, ${g}, ${b})`;
}

/** Average color of a loaded image, darkened a touch — used as the cloth
 * color for a book's back cover and page-edge rims. */
export function averageColor(
  img: CanvasImageSource & { width: number; height: number },
  fallback = '#3a3026'
): string {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 6;
    canvas.height = 6;
    const ctx = canvas.getContext('2d');
    if (!ctx) return fallback;
    ctx.drawImage(img, 0, 0, 6, 6);
    const d = ctx.getImageData(0, 0, 6, 6).data;
    let r = 0,
      g = 0,
      b = 0;
    for (let i = 0; i < d.length; i += 4) {
      r += d[i];
      g += d[i + 1];
      b += d[i + 2];
    }
    const n = d.length / 4;
    const dim = 0.82;
    return `rgb(${Math.round((r / n) * dim)}, ${Math.round((g / n) * dim)}, ${Math.round(
      (b / n) * dim
    )})`;
  } catch {
    return fallback;
  }
}

/** The slice of CanvasRenderingContext2D the page-edge textures need (so they can be tested with a recording stub). */
export interface EdgeCtx {
  fillStyle: string | CanvasGradient | CanvasPattern;
  fillRect(x: number, y: number, w: number, h: number): void;
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): CanvasGradient;
}

/**
 * How the page-block edge textures are laid out. The same texture is used on the fore edge and on the head and tail
 * of the block (three faces of one rounded box), and on all of them the horizontal texture axis `u` runs along the
 * book's thickness (see RoundedBoxGeometry: u along x for the top, bottom and back faces) — that is the direction in
 * which the sheets are stacked. A sheet boundary is therefore a line of constant `u`: a VERTICAL line in the canvas,
 * running along the fore edge's height and along the head's depth. The cover boards overhang the block only at the
 * `u` ends, so a cloth rim (or shading) belongs only there: at the `v` ends the block's edge continues around the
 * rounded corner, and a rim there shows up as a dark wedge at the top and bottom of the fore edge.
 */

/**
 * Which side of the canvas holds the spine end of a face (null — none: the fore edge has paper at both ends).
 * At the spine the cloth wraps over the head and tail of the block, so the head and tail faces need a cloth band
 * there — otherwise the thin rounded strip between the spine and the bottom (or top) of the block shows paper and
 * the pages seem to shine through under the spine. RoundedBoxGeometry mirrors `v` between the top and the bottom
 * face: the spine end is the BOTTOM of the top face's canvas and the TOP of the bottom face's canvas.
 */
export type SpineEnd = 'top' | 'bottom' | null;

/** Fraction of the canvas height covered by the cloth at the spine end (the rounded strip there is ≈2.7%) */
const SPINE_BAND = 0.045;

function drawSpineBand(ctx: EdgeCtx, size: number, cloth: string, end: SpineEnd): void {
  if (!end) return;
  const band = Math.round(SPINE_BAND * size);
  ctx.fillStyle = cloth;
  ctx.fillRect(0, end === 'top' ? 0 : size - band, size, band);
}

/**
 * Natural paper edge: cream paper with fine vertical striations (the stacked sheets), soft shading toward the covers
 * and a cloth-coloured band along the two `u` ends where the cover boards overhang (plus the spine end, see SpineEnd).
 */
export function drawPaperEdges(ctx: EdgeCtx, size: number, cloth: string, spineEnd: SpineEnd = null): void {
  ctx.fillStyle = '#eee2c9';
  ctx.fillRect(0, 0, size, size);

  // Sheet striations: vertical lines (constant u)
  const step = size / 128;
  for (let i = 0; i < 128; i++) {
    const a = 0.05 + Math.abs(Math.sin(i * 2 * 12.9898)) * 0.1;
    ctx.fillStyle = (i * 2) % 6 < 2 ? `rgba(120,100,70,${a})` : `rgba(255,250,236,${a})`;
    ctx.fillRect(i * step, 0, Math.max(1, step / 2), size);
  }
  // Soft shading toward the covers
  const shade = ctx.createLinearGradient(0, 0, size, 0);
  shade.addColorStop(0, 'rgba(90,70,45,0.22)');
  shade.addColorStop(0.12, 'rgba(90,70,45,0)');
  shade.addColorStop(0.88, 'rgba(90,70,45,0)');
  shade.addColorStop(1, 'rgba(90,70,45,0.22)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, size, size);

  // Cloth rim: the cover boards overhanging the page block — only at the u ends
  const rim = Math.round((9 / 256) * size);
  ctx.fillStyle = cloth;
  ctx.fillRect(0, 0, rim, size);
  ctx.fillRect(size - rim, 0, rim, size);
  drawSpineBand(ctx, size, cloth, spineEnd);
}

/**
 * Coloured ("sprayed") edge: a flat colour with fine vertical sheet lines and the same shading toward the covers.
 * Deterministic (no Math.random), so regenerating the texture never makes the edge flicker. The cloth wraps over the
 * head and tail at the spine here too (`cloth` + `spineEnd`).
 */
export function drawSprayedEdges(ctx: EdgeCtx, size: number, color: string, cloth?: string, spineEnd: SpineEnd = null): void {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, size, size);

  const sheets = 160;
  for (let i = 0; i < sheets; i++) {
    const x = (i / sheets) * size;
    const darkAlpha = 0.08 + Math.abs(Math.sin(i * 12.9898)) * 0.12;
    ctx.fillStyle = `rgba(0, 0, 0, ${darkAlpha})`;
    ctx.fillRect(x, 0, 1.2, size);
    ctx.fillStyle = `rgba(255, 255, 255, ${darkAlpha * 0.4})`;
    ctx.fillRect(x + 1.2, 0, 0.8, size);
  }
  const grad = ctx.createLinearGradient(0, 0, size, 0);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.22)');
  grad.addColorStop(0.06, 'transparent');
  grad.addColorStop(0.94, 'transparent');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0.22)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  if (cloth) drawSpineBand(ctx, size, cloth, spineEnd);
}

export function makePageEdgesCanvas(cloth: string, spineEnd: SpineEnd = null): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) drawPaperEdges(ctx, 256, cloth, spineEnd);
  return canvas;
}

export function makeSprayedEdgesCanvas(color: string, cloth?: string, spineEnd: SpineEnd = null): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) drawSprayedEdges(ctx, 512, color, cloth, spineEnd);
  return canvas;
}

/**
 * Ghost spine for an empty upload slot: just a plus glyph in the shelf's
 * cream ink on a transparent background. Same 112x560 aspect as a real
 * spine so it sits in the slot undistorted.
 */
export function makeUploadGhostCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 112;
  canvas.height = 560;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const cx = canvas.width / 2;
  const cy = canvas.height / 2;
  const arm = 16;
  // Pure white: the mesh material's color tints this per shelf theme (cream
  // on walnut, darkened on the light themes where white would vanish).
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - arm, cy);
  ctx.lineTo(cx + arm, cy);
  ctx.moveTo(cx, cy - arm);
  ctx.lineTo(cx, cy + arm);
  ctx.stroke();

  return canvas;
}

export function makeSpineCanvas(title: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 112;
  canvas.height = 560;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const base = stringToColor(title);
  const grad = ctx.createLinearGradient(0, 0, canvas.width, 0);
  grad.addColorStop(0, shade(base, -30));
  grad.addColorStop(0.5, base);
  grad.addColorStop(1, shade(base, -45));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = 'rgba(255, 250, 240, 0.92)';
  ctx.font = '600 40px Georgia, "Songti SC", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let text = title;
  while (text.length > 1 && ctx.measureText(text).width > canvas.height - 60) {
    text = text.slice(0, -2) + '…';
  }
  ctx.fillText(text, 0, 0);
  ctx.restore();

  return canvas;
}

function clampProgress(progress: number): number {
  if (!Number.isFinite(progress)) return 0;
  return Math.max(0, Math.min(1, progress));
}

function isPlaceholderTitle(title: string): boolean {
  return title.trim().toLowerCase() === 'processing...';
}

export function makeProcessingSpineCanvas(
  title: string,
  progress: number
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 112;
  canvas.height = 560;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const p = clampProgress(progress);
  const fog = 0.62 * (1 - p);
  const blur = 8 * (1 - p);

  const grad = ctx.createLinearGradient(0, 0, canvas.width, 0);
  grad.addColorStop(0, '#4c4942');
  grad.addColorStop(0.45, '#777268');
  grad.addColorStop(1, '#393730');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Soft cloth grain and bands. Low progress keeps this intentionally out of
  // focus; high progress reveals a more book-like spine.
  ctx.save();
  ctx.filter = `blur(${blur}px)`;
  for (let y = 0; y < canvas.height; y += 18) {
    const alpha = 0.05 + Math.abs(Math.sin(y * 0.07)) * 0.04;
    ctx.fillStyle = `rgba(255, 246, 226, ${alpha * (0.4 + p)})`;
    ctx.fillRect(10, y, canvas.width - 20, 3);
  }
  const shine = ctx.createLinearGradient(0, 0, canvas.width, 0);
  shine.addColorStop(0, 'rgba(255,255,255,0)');
  shine.addColorStop(0.55, `rgba(255,255,255,${0.12 + p * 0.18})`);
  shine.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = shine;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (!isPlaceholderTitle(title) && p > 0.45) {
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = `rgba(255, 250, 240, ${(p - 0.45) / 0.55})`;
    ctx.font = '600 38px Georgia, "Songti SC", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let text = title;
    while (
      text.length > 1 &&
      ctx.measureText(text).width > canvas.height - 70
    ) {
      text = text.slice(0, -2) + '...';
    }
    ctx.fillText(text, 0, 0);
  } else {
    ctx.fillStyle = `rgba(255, 250, 240, ${0.12 + p * 0.18})`;
    ctx.fillRect(canvas.width / 2 - 10, 90, 20, canvas.height - 180);
  }
  ctx.restore();

  ctx.fillStyle = `rgba(238, 232, 220, ${fog})`;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = `rgba(255, 250, 240, ${0.18 + p * 0.3})`;
  ctx.lineWidth = 2;
  ctx.strokeRect(4, 5, canvas.width - 8, canvas.height - 10);

  return canvas;
}

export function makeProcessingCoverCanvas(
  title: string,
  author: string,
  progress: number
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 600;
  canvas.height = 880;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const p = clampProgress(progress);
  const fog = 0.58 * (1 - p);
  const blur = 10 * (1 - p);

  const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  grad.addColorStop(0, '#6f695f');
  grad.addColorStop(0.52, '#45423b');
  grad.addColorStop(1, '#898174');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.filter = `blur(${blur}px)`;
  ctx.strokeStyle = `rgba(255, 250, 240, ${0.22 + p * 0.36})`;
  ctx.lineWidth = 5;
  ctx.strokeRect(42, 42, canvas.width - 84, canvas.height - 84);

  if (!isPlaceholderTitle(title) && p > 0.45) {
    ctx.fillStyle = `rgba(255, 250, 240, ${(p - 0.45) / 0.55})`;
    ctx.textAlign = 'center';
    ctx.font = '600 50px Georgia, "Songti SC", serif';
    const lines = wrapText(ctx, title, canvas.width - 150);
    const startY = canvas.height / 2 - ((lines.length - 1) * 62) / 2 - 40;
    lines.forEach((line, i) => {
      ctx.fillText(line, canvas.width / 2, startY + i * 62);
    });
    if (author) {
      ctx.font = '400 30px Georgia, "Songti SC", serif';
      ctx.fillStyle = `rgba(255, 250, 240, ${0.35 + p * 0.35})`;
      ctx.fillText(author, canvas.width / 2, canvas.height - 130);
    }
  } else {
    ctx.fillStyle = `rgba(255, 250, 240, ${0.12 + p * 0.22})`;
    ctx.fillRect(150, 310, 300, 28);
    ctx.fillRect(190, 360, 220, 20);
    ctx.fillRect(230, 700, 140, 16);
  }
  ctx.restore();

  ctx.fillStyle = `rgba(238, 232, 220, ${fog})`;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  return canvas;
}

export function makeCoverCanvas(
  title: string,
  author: string
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 600;
  canvas.height = 880;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const base = stringToColor(title);
  ctx.fillStyle = shade(base, -20);
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = 'rgba(255, 250, 240, 0.55)';
  ctx.lineWidth = 4;
  ctx.strokeRect(36, 36, canvas.width - 72, canvas.height - 72);

  ctx.fillStyle = 'rgba(255, 250, 240, 0.95)';
  ctx.textAlign = 'center';
  ctx.font = '600 52px Georgia, "Songti SC", serif';
  const lines = wrapText(ctx, title, canvas.width - 140);
  const startY = canvas.height / 2 - ((lines.length - 1) * 64) / 2 - 60;
  lines.forEach((line, i) => {
    ctx.fillText(line, canvas.width / 2, startY + i * 64);
  });

  ctx.font = '400 32px Georgia, "Songti SC", serif';
  ctx.fillStyle = 'rgba(255, 250, 240, 0.75)';
  ctx.fillText(author, canvas.width / 2, canvas.height - 130);

  return canvas;
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const lines: string[] = [];
  let current = '';
  // Split on spaces for latin text; fall back to per-character for CJK.
  const units = text.includes(' ') ? text.split(' ') : Array.from(text);
  const joiner = text.includes(' ') ? ' ' : '';
  for (const unit of units) {
    const candidate = current ? current + joiner + unit : unit;
    if (ctx.measureText(candidate).width > maxWidth && current) {
      lines.push(current);
      current = unit;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 4);
}
