/**
 * Наближення книжки коліщатком під час читання. Коліщатко рухає лише ціль — пропорційно прокрутці (клацання миші —
 * 0.15, тачпад — дрібними кроками), а камера щокадру плавно підтягується до цілі (approach з lookAround.ts), тож
 * наближення пливе, а не стрибає.
 */

/** Наближення на піксель прокрутки: клацання коліщатка в Chromium — 100 px → 0.15 */
export const ZOOM_PER_PIXEL = 0.0015;
/** Як швидко камера доганяє ціль (approach): ~0.25 с на більшу частину шляху */
export const ZOOM_EASE = 9;
/** Одна подія не зрушує ціль далі, ніж на два клацання (прискорене коліщатко, «сторінкові» дельти) */
const MAX_STEP = 0.3;
const LINE_PX = 33;
const PAGE_PX = 800;

/** Нова ціль наближення (0 — книжка цілком, 1 — найближче) після прокрутки deltaY у режимі deltaMode */
export function wheelZoomTarget(target: number, deltaY: number, deltaMode = 0): number {
  const px = deltaMode === 1 ? deltaY * LINE_PX : deltaMode === 2 ? deltaY * PAGE_PX : deltaY;
  if (!Number.isFinite(px)) return target;
  const step = Math.max(-MAX_STEP, Math.min(MAX_STEP, -px * ZOOM_PER_PIXEL));
  return Math.min(1, Math.max(0, target + step));
}
