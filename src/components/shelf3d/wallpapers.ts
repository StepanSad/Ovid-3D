// Шпалери для стіни за шафою: процедурні безшовні плитки на canvas (без зовнішніх картинок і ліцензій).
// Кожен візерунок малюється в квадраті s×s і повторюється без шва; розміри задано через s, тож та сама
// функція малює і плитку для стіни, і мініатюру для меню.
import { seededRandom } from './woodTexture';

export interface WallpaperDef {
  id: string;
  names: { uk: string; en: string };
  /** Розмір плитки у світових одиницях (1 = висота книжки ≈ 24 см). */
  tile: number;
  /** Колір плінтуса під цими шпалерами. */
  skirting: string;
  /** Основний колір — для кнопки в доку. */
  swatch: string;
  draw: (ctx: CanvasRenderingContext2D, s: number, rand: () => number) => void;
}

const TAU = Math.PI * 2;

/** Папір: тон, дрібне зерно й ледь помітні вертикальні волокна (у штукатурки волокон немає). */
function paper(ctx: CanvasRenderingContext2D, s: number, base: string, rand: () => number, grain = 0.07, fibers = true) {
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, s, s);
  const dots = Math.round((s * s) / 18);
  for (let i = 0; i < dots; i++) {
    const light = rand() > 0.5;
    ctx.fillStyle = light ? `rgba(255,255,255,${grain * rand()})` : `rgba(0,0,0,${grain * rand()})`;
    ctx.fillRect(rand() * s, rand() * s, 1, 1);
  }
  for (let i = 0; i < (fibers ? 10 : 0); i++) {
    ctx.fillStyle = `rgba(${rand() > 0.5 ? '255,255,255' : '0,0,0'},${0.012 + rand() * 0.018})`;
    ctx.fillRect(rand() * s, 0, 1 + rand() * s * 0.02, s);
  }
}

/** Малює фігуру дев'ять разів зі зсувом на плитку — мотив біля краю продовжується з іншого боку. */
function wrapped(s: number, x: number, y: number, draw: (x: number, y: number) => void) {
  for (const dx of [-s, 0, s]) for (const dy of [-s, 0, s]) draw(x + dx, y + dy);
}

/** Загострений листок довжини len від точки (x, y) під кутом angle (0 — вгору). */
function leaf(ctx: CanvasRenderingContext2D, x: number, y: number, len: number, wid: number, angle: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(wid, -len * 0.45, 0, -len);
  ctx.quadraticCurveTo(-wid, -len * 0.45, 0, 0);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function ellipse(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  ctx.fill();
}

/**
 * Вигнутий листок від основи (sx, sy) до кінчика (ex, ey): серединна жилка — дуга з прогином bend,
 * ширина width; curl > 0 — завиток-кільце на кінчику.
 */
function curlLeaf(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  ex: number,
  ey: number,
  bend: number,
  width: number,
  curl = 0
) {
  const dx = ex - sx;
  const dy = ey - sy;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const cx = (sx + ex) / 2 + nx * bend;
  const cy = (sy + ey) / 2 + ny * bend;
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.quadraticCurveTo(cx + nx * width, cy + ny * width, ex, ey);
  ctx.quadraticCurveTo(cx - nx * width, cy - ny * width, sx, sy);
  ctx.closePath();
  ctx.fill();
  if (curl > 0) {
    ctx.lineWidth = curl * 0.5;
    ctx.beginPath();
    ctx.arc(ex + nx * curl * 0.7, ey + ny * curl * 0.7, curl, 0, TAU);
    ctx.stroke();
  }
}

/**
 * Дамаський медальйон з центром (cx, cy) і висотою h: вертикальна вісь, листя здіймається вгору й
 * назовні (як ліра), угорі — бутон із віночком, унизу — підвіска. Права половина малюється, ліва — дзеркало.
 */
function damaskMotif(ctx: CanvasRenderingContext2D, cx: number, cy: number, h: number) {
  const u = h;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineCap = 'round';
  // осердя: стебло й бутон
  ellipse(ctx, 0, u * 0.02, u * 0.045, u * 0.2);
  curlLeaf(ctx, 0, -u * 0.14, 0, -u * 0.44, 0, u * 0.07);
  curlLeaf(ctx, 0, u * 0.18, 0, u * 0.45, 0, u * 0.055);
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    // віночок навколо бутона
    curlLeaf(ctx, u * 0.01, -u * 0.2, u * 0.13, -u * 0.41, -u * 0.03, u * 0.04);
    // головна пара: здіймається вгору й назовні, завиток на кінчику
    curlLeaf(ctx, u * 0.015, -u * 0.02, u * 0.27, -u * 0.27, -u * 0.07, u * 0.085, u * 0.032);
    // нижня пара: майже горизонтальна, злегка поникла
    curlLeaf(ctx, u * 0.015, u * 0.07, u * 0.26, u * 0.12, u * 0.06, u * 0.07, u * 0.028);
    // підвіска: дві малі краплі біля нижнього листка
    curlLeaf(ctx, 0, u * 0.24, u * 0.09, u * 0.38, u * 0.02, u * 0.035);
    // крапки-ягоди між листям
    ellipse(ctx, u * 0.33, -u * 0.06, u * 0.022, u * 0.022);
    ellipse(ctx, u * 0.17, u * 0.3, u * 0.018, u * 0.018);
    ellipse(ctx, u * 0.2, -u * 0.38, u * 0.016, u * 0.016);
    ctx.restore();
  }
  ctx.restore();
}

/** Між медальйонами — невеликий ромб із крапками над і під ним (без «зірки»). */
function damaskSpray(ctx: CanvasRenderingContext2D, cx: number, cy: number, h: number) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.moveTo(0, -h * 0.11);
  ctx.quadraticCurveTo(h * 0.035, 0, 0, h * 0.11);
  ctx.quadraticCurveTo(-h * 0.035, 0, 0, -h * 0.11);
  ctx.closePath();
  ctx.fill();
  curlLeaf(ctx, 0, 0, h * 0.07, -h * 0.04, -h * 0.01, h * 0.02);
  curlLeaf(ctx, 0, 0, -h * 0.07, -h * 0.04, h * 0.01, h * 0.02);
  ellipse(ctx, 0, -h * 0.16, h * 0.016, h * 0.016);
  ellipse(ctx, 0, h * 0.16, h * 0.016, h * 0.016);
  ctx.restore();
}

function damask(base: string, motif: string, highlight: string) {
  return (ctx: CanvasRenderingContext2D, s: number, rand: () => number) => {
    paper(ctx, s, base, rand, 0.06);
    const h = s * 0.46;
    // напівзсув: медальйони в шаховому порядку
    const spots: [number, number][] = [
      [s * 0.25, s * 0.25],
      [s * 0.75, s * 0.75],
    ];
    const sprays: [number, number][] = [
      [s * 0.75, s * 0.25],
      [s * 0.25, s * 0.75],
    ];
    ctx.fillStyle = highlight;
    ctx.strokeStyle = highlight;
    for (const [x, y] of spots) wrapped(s, x + s * 0.004, y + s * 0.006, (a, b) => damaskMotif(ctx, a, b, h));
    ctx.fillStyle = motif;
    ctx.strokeStyle = motif;
    for (const [x, y] of spots) wrapped(s, x, y, (a, b) => damaskMotif(ctx, a, b, h));
    for (const [x, y] of sprays) wrapped(s, x, y, (a, b) => damaskSpray(ctx, a, b, h));
  };
}

function fleurDeLis(ctx: CanvasRenderingContext2D, cx: number, cy: number, h: number) {
  ctx.save();
  ctx.translate(cx, cy);
  leaf(ctx, 0, h * 0.08, h * 0.5, h * 0.14, 0);
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    leaf(ctx, h * 0.04, h * 0.1, h * 0.34, h * 0.1, 0.78);
    ellipse(ctx, h * 0.26, -h * 0.06, h * 0.045, h * 0.045);
    leaf(ctx, h * 0.03, h * 0.2, h * 0.16, h * 0.06, 2.4);
    ctx.restore();
  }
  ctx.fillRect(-h * 0.17, h * 0.09, h * 0.34, h * 0.055);
  leaf(ctx, 0, h * 0.16, h * 0.17, h * 0.06, Math.PI);
  ctx.restore();
}

function flower(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, petal: string, centre: string, angle: number) {
  ctx.fillStyle = petal;
  for (let i = 0; i < 5; i++) {
    const a = angle + (i * TAU) / 5;
    ellipse(ctx, x + Math.cos(a) * r * 0.55, y + Math.sin(a) * r * 0.55, r * 0.5, r * 0.32, a);
  }
  ctx.fillStyle = centre;
  ellipse(ctx, x, y, r * 0.24, r * 0.24);
}

/** Точки, розкидані рівномірно без скупчень (сітка з тремтінням). */
function jitterGrid(n: number, s: number, rand: () => number, jitter = 0.7): [number, number][] {
  const out: [number, number][] = [];
  const cell = s / n;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      out.push([(i + 0.5 + (rand() - 0.5) * jitter) * cell, (j + 0.5 + (rand() - 0.5) * jitter) * cell]);
    }
  }
  return out;
}

export const WALLPAPERS: WallpaperDef[] = [
  {
    id: 'damask-olive',
    names: { uk: 'Оливковий дамаск', en: 'Olive damask' },
    tile: 2.0,
    skirting: '#2e251c',
    swatch: '#4c5537',
    draw: damask('#454d33', '#56603f', '#3c4330'),
  },
  {
    id: 'damask-claret',
    names: { uk: 'Бордовий дамаск', en: 'Claret damask' },
    tile: 2.0,
    skirting: '#2b211b',
    swatch: '#5c242b',
    draw: damask('#541f26', '#682a32', '#481a20'),
  },
  {
    id: 'damask-cream',
    names: { uk: 'Кремовий дамаск', en: 'Cream damask' },
    tile: 2.0,
    skirting: '#efe9de',
    swatch: '#e4dac3',
    draw: damask('#e7ddc6', '#d6c9ab', '#efe7d4'),
  },
  {
    id: 'fleur-de-lis',
    names: { uk: 'Королівські лілеї', en: 'Fleur-de-lis' },
    tile: 1.6,
    skirting: '#1b1815',
    swatch: '#2f3c53',
    draw: (ctx, s, rand) => {
      paper(ctx, s, '#2d3a50', rand, 0.06);
      ctx.fillStyle = '#26324a';
      for (const [x, y] of [
        [s * 0.25, s * 0.25],
        [s * 0.75, s * 0.75],
      ]) {
        wrapped(s, x + s * 0.006, y + s * 0.008, (a, b) => fleurDeLis(ctx, a, b, s * 0.34));
      }
      ctx.fillStyle = '#b4945a';
      for (const [x, y] of [
        [s * 0.25, s * 0.25],
        [s * 0.75, s * 0.75],
      ]) {
        wrapped(s, x, y, (a, b) => fleurDeLis(ctx, a, b, s * 0.34));
      }
      ctx.fillStyle = 'rgba(180,148,90,0.55)';
      for (const [x, y] of [
        [s * 0.75, s * 0.25],
        [s * 0.25, s * 0.75],
      ]) {
        wrapped(s, x, y, (a, b) => ellipse(ctx, a, b, s * 0.012, s * 0.012));
      }
    },
  },
  {
    id: 'regency-stripe',
    names: { uk: 'Смуги «Регентство»', en: 'Regency stripe' },
    tile: 1.6,
    skirting: '#efe9de',
    swatch: '#c3c9a8',
    draw: (ctx, s, rand) => {
      paper(ctx, s, '#ebe2cb', rand, 0.05);
      const unit = s / 4;
      for (let k = 0; k < 4; k++) {
        const x0 = k * unit;
        ctx.fillStyle = '#b6bf9e';
        ctx.fillRect(x0 + unit * 0.5, 0, unit * 0.36, s);
        ctx.fillStyle = '#c3a45e';
        ctx.fillRect(x0 + unit * 0.47, 0, unit * 0.015, s);
        ctx.fillRect(x0 + unit * 0.875, 0, unit * 0.015, s);
        ctx.fillStyle = 'rgba(182,191,158,0.55)';
        ctx.fillRect(x0 + unit * 0.2, 0, unit * 0.04, s);
      }
    },
  },
  {
    id: 'pinstripe-navy',
    names: { uk: 'Темно-синя тонка смужка', en: 'Navy pinstripe' },
    tile: 1.2,
    skirting: '#191512',
    swatch: '#22304a',
    draw: (ctx, s, rand) => {
      paper(ctx, s, '#1f2a3d', rand, 0.06);
      const step = s / 8;
      for (let k = 0; k < 8; k++) {
        ctx.fillStyle = k % 2 === 0 ? 'rgba(201,177,122,0.55)' : 'rgba(120,140,175,0.35)';
        ctx.fillRect(k * step + step * 0.5, 0, Math.max(1, s * 0.004), s);
      }
    },
  },
  {
    id: 'ditsy-floral',
    names: { uk: 'Дрібні квіти', en: 'Ditsy floral' },
    tile: 1.3,
    skirting: '#efe9de',
    swatch: '#e6dcc6',
    draw: (ctx, s, rand) => {
      paper(ctx, s, '#efe6d2', rand, 0.05);
      const petals = ['#c98383', '#8aa2c4', '#e2b867', '#b993b8'];
      for (const [x, y] of jitterGrid(6, s, rand)) {
        const r = s * (0.028 + rand() * 0.014);
        const a = rand() * TAU;
        const petal = petals[Math.floor(rand() * petals.length)];
        wrapped(s, x, y, (px, py) => {
          ctx.fillStyle = '#8ea775';
          leaf(ctx, px, py, r * 2.1, r * 0.55, a + 2.3);
          leaf(ctx, px, py, r * 1.8, r * 0.5, a - 2.3);
          flower(ctx, px, py, r, petal, '#f3d58a', a);
        });
      }
    },
  },
  {
    id: 'trellis-sage',
    names: { uk: 'Шавлієва решітка', en: 'Sage trellis' },
    tile: 1.5,
    skirting: '#efe9de',
    swatch: '#cfd7c1',
    draw: (ctx, s, rand) => {
      paper(ctx, s, '#d3dbc6', rand, 0.05);
      const amp = s / 7.5;
      const strokeFamily = (width: number, color: string) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.lineCap = 'round';
        for (const sign of [-1, 1]) {
          for (let k = -1; k <= 2; k++) {
            ctx.beginPath();
            for (let i = 0; i <= 96; i++) {
              const y = (i / 96) * s;
              const x = k * (s / 2) + sign * amp * Math.sin((TAU * y) / s);
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.stroke();
          }
        }
      };
      strokeFamily(s * 0.026, '#f4f1e6');
      strokeFamily(s * 0.006, '#9fac85');
      ctx.fillStyle = '#9fac85';
      for (let k = 0; k <= 2; k++) {
        for (const y of [0, s / 2, s]) wrapped(s, k * (s / 2), y, (a, b) => ellipse(ctx, a, b, s * 0.014, s * 0.014));
      }
    },
  },
  {
    id: 'artdeco-fans',
    names: { uk: 'Ар-деко віяла', en: 'Art deco fans' },
    tile: 1.6,
    skirting: '#14110e',
    swatch: '#17263a',
    draw: (ctx, s, rand) => {
      paper(ctx, s, '#142131', rand, 0.05);
      const r = s / 8;
      const rows = 8;
      // від задніх рядів до передніх: кожне віяло перекриває низ попереднього ряду
      for (let row = -1; row <= rows + 1; row++) {
        const y = row * r;
        const offset = row % 2 === 0 ? 0 : r;
        for (let k = -1; k <= 4; k++) {
          const x = k * 2 * r + offset;
          ctx.fillStyle = '#18293c';
          ctx.beginPath();
          ctx.arc(x, y, r, Math.PI, 0);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = '#c4a25d';
          ctx.lineWidth = Math.max(1, s * 0.004);
          for (const f of [1, 0.74, 0.48]) {
            ctx.beginPath();
            ctx.arc(x, y, r * f, Math.PI, 0);
            ctx.stroke();
          }
          for (let ray = 1; ray < 6; ray++) {
            const a = Math.PI + (ray * Math.PI) / 6;
            ctx.beginPath();
            ctx.moveTo(x + Math.cos(a) * r * 0.48, y + Math.sin(a) * r * 0.48);
            ctx.lineTo(x + Math.cos(a) * r * 0.74, y + Math.sin(a) * r * 0.74);
            ctx.stroke();
          }
        }
      }
    },
  },
  {
    id: 'harlequin',
    names: { uk: 'Арлекін', en: 'Harlequin' },
    tile: 1.6,
    skirting: '#231915',
    swatch: '#62262b',
    draw: (ctx, s, rand) => {
      paper(ctx, s, '#4f1d22', rand, 0.05);
      const dw = s / 4;
      const dh = s / 3;
      for (let j = -1; j <= 6; j++) {
        const y = (j * dh) / 2;
        const off = j % 2 === 0 ? 0 : dw / 2;
        for (let i = -1; i <= 4; i++) {
          const x = i * dw + off;
          ctx.fillStyle = (i + j) % 2 === 0 ? '#6b282e' : '#521e24';
          ctx.beginPath();
          ctx.moveTo(x, y - dh / 2);
          ctx.lineTo(x + dw / 2, y);
          ctx.lineTo(x, y + dh / 2);
          ctx.lineTo(x - dw / 2, y);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = 'rgba(190,152,86,0.75)';
          ctx.lineWidth = Math.max(1, s * 0.003);
          ctx.stroke();
        }
      }
    },
  },
  {
    id: 'botanical',
    names: { uk: 'Ботанічне листя', en: 'Botanical leaves' },
    tile: 1.5,
    skirting: '#efe9de',
    swatch: '#dcd9c0',
    draw: (ctx, s, rand) => {
      paper(ctx, s, '#ebe4d0', rand, 0.05);
      const greens = ['#6f8f5c', '#8ca777', '#5f7f55'];
      for (const [x, y] of jitterGrid(4, s, rand, 0.5)) {
        const a = rand() * TAU;
        const len = s * (0.15 + rand() * 0.05);
        const col = greens[Math.floor(rand() * greens.length)];
        wrapped(s, x, y, (px, py) => {
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(a);
          ctx.strokeStyle = '#5d7a4d';
          ctx.lineWidth = Math.max(1, s * 0.004);
          ctx.beginPath();
          ctx.moveTo(0, len / 2);
          ctx.quadraticCurveTo(len * 0.12, 0, 0, -len / 2);
          ctx.stroke();
          ctx.fillStyle = col;
          for (let i = 0; i < 5; i++) {
            const t = i / 5 - 0.4;
            const side = i % 2 === 0 ? 1 : -1;
            leaf(ctx, len * 0.04, t * len, len * 0.32, len * 0.1, side * 0.95);
          }
          leaf(ctx, 0, -len / 2 + len * 0.02, len * 0.26, len * 0.08, 0);
          ctx.restore();
        });
      }
    },
  },
  {
    id: 'polka-dots',
    names: { uk: 'Пудровий горошок', en: 'Powder dots' },
    tile: 1.2,
    skirting: '#efe9de',
    swatch: '#c9a99a',
    draw: (ctx, s, rand) => {
      paper(ctx, s, '#c4a395', rand, 0.05);
      const n = 6;
      const step = s / n;
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const x = i * step + (j % 2 === 0 ? step / 4 : (3 * step) / 4);
          const y = j * step + step / 2;
          wrapped(s, x, y, (a, b) => {
            ctx.fillStyle = 'rgba(80,50,40,0.18)';
            ellipse(ctx, a + s * 0.003, b + s * 0.004, s * 0.022, s * 0.022);
            ctx.fillStyle = '#efe2d4';
            ellipse(ctx, a, b, s * 0.022, s * 0.022);
          });
        }
      }
    },
  },
  {
    id: 'plaster',
    names: { uk: 'Тепла штукатурка', en: 'Warm plaster' },
    tile: 3.0,
    skirting: '#3a2e24',
    swatch: '#b5a189',
    draw: (ctx, s, rand) => {
      ctx.fillStyle = '#b3a088';
      ctx.fillRect(0, 0, s, s);
      // Ледь помітні плями фарби (без контрастних «хмар», які видно як повтор)
      for (let i = 0; i < 90; i++) {
        const x = rand() * s;
        const y = rand() * s;
        const r = s * (0.04 + rand() * 0.1);
        const light = rand() > 0.5;
        wrapped(s, x, y, (a, b) => {
          const g = ctx.createRadialGradient(a, b, 0, a, b, r);
          g.addColorStop(0, light ? 'rgba(255,245,225,0.045)' : 'rgba(60,40,25,0.04)');
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.fillRect(a - r, b - r, r * 2, r * 2);
        });
      }
      // Сліди шпателя: короткі пологі дуги
      ctx.lineCap = 'round';
      for (let i = 0; i < 160; i++) {
        const x = rand() * s;
        const y = rand() * s;
        const len = s * (0.05 + rand() * 0.09);
        const a = (rand() - 0.5) * 0.9;
        const light = rand() > 0.45;
        ctx.strokeStyle = light ? 'rgba(255,248,232,0.07)' : 'rgba(70,50,30,0.05)';
        ctx.lineWidth = Math.max(1, s * (0.004 + rand() * 0.008));
        wrapped(s, x, y, (px, py) => {
          ctx.beginPath();
          ctx.moveTo(px - Math.cos(a) * len / 2, py - Math.sin(a) * len / 2);
          ctx.quadraticCurveTo(px, py - len * 0.08, px + Math.cos(a) * len / 2, py + Math.sin(a) * len / 2);
          ctx.stroke();
        });
      }
      paper(ctx, s, 'rgba(0,0,0,0)', rand, 0.1, false);
    },
  },
  {
    id: 'wood-panel',
    names: { uk: 'Дерев’яна вагонка', en: 'Wood panelling' },
    tile: 2.0,
    skirting: '#3e2f20',
    swatch: '#7e5d3e',
    draw: (ctx, s, rand) => {
      const n = 4;
      const w = s / n;
      for (let k = 0; k < n; k++) {
        const tone = 0.9 + rand() * 0.2;
        ctx.fillStyle = `rgb(${Math.round(124 * tone)},${Math.round(92 * tone)},${Math.round(62 * tone)})`;
        ctx.fillRect(k * w, 0, w, s);
        for (let g = 0; g < 26; g++) {
          const x0 = k * w + rand() * w;
          const amp = w * (0.01 + rand() * 0.03);
          const ph = rand() * TAU;
          ctx.strokeStyle = `rgba(${rand() > 0.5 ? '60,38,20' : '170,128,86'},${0.08 + rand() * 0.12})`;
          ctx.lineWidth = Math.max(1, s * (0.0015 + rand() * 0.003));
          ctx.beginPath();
          for (let i = 0; i <= 32; i++) {
            const y = (i / 32) * s;
            const x = x0 + amp * Math.sin((TAU * y) / s + ph);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
        ctx.fillStyle = 'rgba(30,18,8,0.55)';
        ctx.fillRect(k * w, 0, Math.max(1, s * 0.005), s);
        ctx.fillStyle = 'rgba(255,230,190,0.12)';
        ctx.fillRect(k * w + Math.max(1, s * 0.005), 0, Math.max(1, s * 0.003), s);
      }
    },
  },
  {
    id: 'brick',
    names: { uk: 'Цегла', en: 'Brick' },
    tile: 2.0,
    skirting: '#2a231e',
    swatch: '#8e4a37',
    draw: (ctx, s, rand) => {
      ctx.fillStyle = '#b4a797';
      ctx.fillRect(0, 0, s, s);
      const rows = 8;
      const h = s / rows;
      const w = s / 2;
      const mortar = Math.max(1, s * 0.012);
      for (let j = 0; j < rows; j++) {
        const off = j % 2 === 0 ? 0 : w / 2;
        for (let i = -1; i < 3; i++) {
          const x = i * w + off;
          const tone = 0.82 + rand() * 0.28;
          const red = Math.round(142 * tone);
          ctx.fillStyle = `rgb(${red},${Math.round(72 * tone)},${Math.round(54 * tone)})`;
          ctx.fillRect(x + mortar / 2, j * h + mortar / 2, w - mortar, h - mortar);
          for (let d = 0; d < 40; d++) {
            ctx.fillStyle = `rgba(${rand() > 0.5 ? '255,220,190' : '40,20,10'},${0.05 + rand() * 0.08})`;
            ctx.fillRect(x + rand() * w, j * h + rand() * h, 1 + rand() * 2, 1 + rand() * 2);
          }
        }
      }
    },
  },
];

export const DEFAULT_WALLPAPER_ID = WALLPAPERS[0].id;

export function getWallpaper(id: string | null | undefined): WallpaperDef {
  return WALLPAPERS.find((w) => w.id === id) ?? WALLPAPERS[0];
}

/** Плитка шпалер size×size (для стіни — 512, для мініатюри — менше). */
export function renderWallpaperTile(def: WallpaperDef, size: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (ctx) def.draw(ctx, size, seededRandom(`wallpaper:${def.id}`));
  return c;
}

const STORAGE_KEY = 'ovid_wallpaper';

export function loadWallpaperPref(): string {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && WALLPAPERS.some((w) => w.id === saved)) return saved;
  } catch {
    /* сховище недоступне */
  }
  return DEFAULT_WALLPAPER_ID;
}

export function saveWallpaperPref(id: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {
    /* сховище недоступне — вибір проживе до перезапуску */
  }
}
