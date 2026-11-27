/** Прямокутник у частках сторінки (0..1): x0/y0 — лівий верх, x1/y1 — правий низ. */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Значення на p-му перцентилі (0..1) відсортованого масиву. */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))));
  return sorted[idx];
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Розширює бокс на відступ (у частках сторінки) і тримає його в межах сторінки. */
export function padBox(b: Box, padX: number, padTop: number, padBottom: number = padTop): Box {
  return { x0: clamp01(b.x0 - padX), y0: clamp01(b.y0 - padTop), x1: clamp01(b.x1 + padX), y1: clamp01(b.y1 + padBottom) };
}

export function unionBox(a: Box, b: Box): Box {
  return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
}

/**
 * Спільна рамка обрізання для всього документа: беремо «типові» межі тексту (5-й/95-й перцентиль),
 * тож сторінки з ілюстраціями на всю сторінку не розтягують рамку, а текст на всіх сторінках
 * лишається на одному й тому ж місці.
 */
export function globalContentBox(boxes: Box[]): Box | null {
  if (boxes.length === 0) return null;
  if (boxes.length < 5) return boxes.reduce(unionBox);
  return {
    x0: percentile(boxes.map((b) => b.x0), 0.05),
    y0: percentile(boxes.map((b) => b.y0), 0.05),
    x1: percentile(boxes.map((b) => b.x1), 0.95),
    y1: percentile(boxes.map((b) => b.y1), 0.95),
  };
}

/**
 * Підганяє рамку під співвідношення сторін аркуша (ширина / висота = aspect): зайве місце
 * додається симетрично, а рамка зсувається так, щоб лишитись у межах сторінки.
 * pw / ph — розміри сторінки в будь-яких однакових одиницях.
 */
export function fitBoxToAspect(b: Box, pw: number, ph: number, aspect: number): Box {
  let { x0, y0, x1, y1 } = b;
  const w = (x1 - x0) * pw;
  const h = (y1 - y0) * ph;
  if (w <= 0 || h <= 0) return { x0: 0, y0: 0, x1: 1, y1: 1 };

  if (w / h < aspect) {
    const grow = (h * aspect / pw - (x1 - x0)) / 2;
    x0 -= grow;
    x1 += grow;
  } else {
    const grow = (w / aspect / ph - (y1 - y0)) / 2;
    y0 -= grow;
    y1 += grow;
  }
  if (x0 < 0) {
    x1 -= x0;
    x0 = 0;
  }
  if (x1 > 1) {
    x0 -= x1 - 1;
    x1 = 1;
  }
  if (y0 < 0) {
    y1 -= y0;
    y0 = 0;
  }
  if (y1 > 1) {
    y0 -= y1 - 1;
    y1 = 1;
  }
  return { x0: clamp01(x0), y0: clamp01(y0), x1: clamp01(x1), y1: clamp01(y1) };
}
