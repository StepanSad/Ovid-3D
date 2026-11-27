import { describe, expect, it } from 'vitest';
import { drawPaperEdges, drawSprayedEdges, EdgeCtx } from '../../src/components/shelf3d/fallbackTextures';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  style: string;
}

/** A recording stand-in for the 2D context: every fillRect is logged with the fill style that was active. */
function recorder() {
  const rects: Rect[] = [];
  const gradients: number[][] = [];
  let fillStyle: unknown = '';
  const ctx = {
    get fillStyle() {
      return fillStyle as string;
    },
    set fillStyle(v: string) {
      fillStyle = v;
    },
    fillRect(x: number, y: number, w: number, h: number) {
      rects.push({ x, y, w, h, style: typeof fillStyle === 'string' ? fillStyle : 'gradient' });
    },
    createLinearGradient(x0: number, y0: number, x1: number, y1: number) {
      gradients.push([x0, y0, x1, y1]);
      return { addColorStop() {} } as unknown as CanvasGradient;
    },
  } as EdgeCtx;
  return { ctx, rects, gradients };
}

describe('page-edge textures: the sheet lines run along the fore edge, not across it', () => {
  // На бічній грані, голові й хвості блоку горизонтальна вісь текстури (u) іде вздовж товщини книжки, де лежить стос
  // аркушів, тож межа між аркушами — лінія сталого u: вертикальна на полотні (довга по висоті/глибині).
  const isVerticalLine = (r: Rect, size: number) => r.y === 0 && r.h === size && r.w <= 2;

  it('paper edge: striations are vertical lines spread across the whole width', () => {
    const { ctx, rects } = recorder();
    drawPaperEdges(ctx, 256, '#445566');
    const lines = rects.filter((r) => r.style.startsWith('rgba(120,100,70') || r.style.startsWith('rgba(255,250,236'));
    expect(lines).toHaveLength(128);
    expect(lines.every((r) => isVerticalLine(r, 256))).toBe(true);
    expect(lines.map((r) => r.x)).toEqual(Array.from({ length: 128 }, (_, i) => i * 2)); // як і раніше: по одній лінії кожні 2 px
  });

  it('paper edge: the cloth rim sits only at the two ends where the covers overhang, never along the top or bottom', () => {
    const { ctx, rects, gradients } = recorder();
    drawPaperEdges(ctx, 256, '#445566');
    const rim = rects.filter((r) => r.style === '#445566');
    expect(rim).toHaveLength(2);
    expect(rim.map((r) => r.x).sort((a, b) => a - b)).toEqual([0, 256 - 9]);
    expect(rim.every((r) => r.y === 0 && r.h === 256 && r.w === 9)).toBe(true);
    // затемнення до палітурок теж лише вздовж u
    expect(gradients).toEqual([[0, 0, 256, 0]]);
    // жодного прямокутника, що тягнеться горизонтально вузькою смугою
    expect(rects.some((r) => r.w === 256 && r.h < 256)).toBe(false);
  });

  it('paper edge, head and tail: cloth wraps over the block at the spine end only (no pages shining through under the spine)', () => {
    // верхня грань: корінець унизу полотна; нижня: угорі (RoundedBoxGeometry дзеркалить v)
    const bottom = recorder();
    drawPaperEdges(bottom.ctx, 256, '#445566', 'bottom');
    const bandB = bottom.rects.filter((r) => r.style === '#445566' && r.w === 256);
    expect(bandB).toHaveLength(1);
    expect(bandB[0]).toEqual({ x: 0, y: 256 - 12, w: 256, h: 12, style: '#445566' });

    const top = recorder();
    drawPaperEdges(top.ctx, 256, '#445566', 'top');
    const bandT = top.rects.filter((r) => r.style === '#445566' && r.w === 256);
    expect(bandT).toEqual([{ x: 0, y: 0, w: 256, h: 12, style: '#445566' }]);

    // а бічна грань тканини зверху й знизу не має: жодної горизонтальної смуги
    const fore = recorder();
    drawPaperEdges(fore.ctx, 256, '#445566', null);
    expect(fore.rects.some((r) => r.w === 256 && r.h < 256)).toBe(false);
  });

  it('paper edge scales with the canvas size (the rim stays 9/256 of the width)', () => {
    const { ctx, rects } = recorder();
    drawPaperEdges(ctx, 512, '#000000');
    const rim = rects.filter((r) => r.style === '#000000');
    expect(rim.map((r) => r.w)).toEqual([18, 18]);
    expect(rim.map((r) => r.x).sort((a, b) => a - b)).toEqual([0, 512 - 18]);
  });

  it('sprayed edge: 160 vertical sheet lines (dark and light) over the chosen colour, shaded toward the covers', () => {
    const { ctx, rects, gradients } = recorder();
    drawSprayedEdges(ctx, 512, '#cdbf9a');
    expect(rects[0]).toEqual({ x: 0, y: 0, w: 512, h: 512, style: '#cdbf9a' });
    const dark = rects.filter((r) => r.style.startsWith('rgba(0, 0, 0, 0.') && r.w === 1.2);
    const light = rects.filter((r) => r.style.startsWith('rgba(255, 255, 255') && r.w === 0.8);
    expect(dark).toHaveLength(160);
    expect(light).toHaveLength(160);
    for (const r of [...dark, ...light]) {
      expect(isVerticalLine(r, 512)).toBe(true);
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.x).toBeLessThan(512);
    }
    expect(dark.map((r) => r.x)).toEqual([...dark.map((r) => r.x)].sort((a, b) => a - b));
    expect(gradients).toEqual([[0, 0, 512, 0]]);
  });

  it('sprayed edge: the old bug — horizontal lines across the fore edge — is gone', () => {
    const { ctx, rects } = recorder();
    drawSprayedEdges(ctx, 512, '#cdbf9a');
    // повноширинні смуги (w = 512) допустимі лише як заливка й затемнення на всю площу
    const fullWidth = rects.filter((r) => r.w === 512);
    expect(fullWidth.every((r) => r.h === 512)).toBe(true);
  });

  it('sprayed edge: the cloth wraps over head and tail at the spine end too, and nowhere else', () => {
    const withCloth = recorder();
    drawSprayedEdges(withCloth.ctx, 512, '#cdbf9a', '#223344', 'bottom');
    const band = withCloth.rects.filter((r) => r.style === '#223344');
    expect(band).toEqual([{ x: 0, y: 512 - 23, w: 512, h: 23, style: '#223344' }]);

    // без корінця (бічна грань) чи без кольору тканини смуги немає
    const fore = recorder();
    drawSprayedEdges(fore.ctx, 512, '#cdbf9a', '#223344', null);
    expect(fore.rects.some((r) => r.style === '#223344')).toBe(false);
    const noCloth = recorder();
    drawSprayedEdges(noCloth.ctx, 512, '#cdbf9a', undefined, 'top');
    expect(noCloth.rects.some((r) => r.w === 512 && r.h < 512)).toBe(false);
  });

  it('sprayed edge is deterministic: regenerating the texture gives the same picture', () => {
    const a = recorder();
    const b = recorder();
    drawSprayedEdges(a.ctx, 512, '#8a2b1f');
    drawSprayedEdges(b.ctx, 512, '#8a2b1f');
    expect(a.rects).toEqual(b.rects);
  });
});
