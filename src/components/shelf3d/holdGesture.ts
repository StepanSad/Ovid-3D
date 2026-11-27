// Затиснення мишею з круглим прогресом — захист від випадкових клацань для змін форми шафи.
// Кільце з'являється не відразу (звичайне клацання його не показує), заповнюється, і лише тоді дія
// спрацьовує. Рух миші далі за допуск або відпускання раніше — скасування.

export type HoldKind = 'stretch-left' | 'stretch-right' | 'stretch-top' | 'add-divider' | 'remove-divider';

/** Через скільки мс після натискання з'являється кільце. */
export const HOLD_DELAY_MS = 140;
/** Скільки мс заповнюється кільце. */
export const HOLD_FILL_MS = 650;
export const HOLD_TOTAL_MS = HOLD_DELAY_MS + HOLD_FILL_MS;
/** Клацання одразу після спрацювання затиснення ігноруємо (браузер шле click після pointerup). */
export const HOLD_CLICK_GUARD_MS = 450;

export function holdMoveTolerance(pointerType: string | undefined): number {
  return pointerType === 'touch' ? 12 : 7;
}

/** Частка заповнення кільця через elapsedMs після натискання (0…1). */
export function holdProgress(elapsedMs: number): number {
  return Math.min(1, Math.max(0, (elapsedMs - HOLD_DELAY_MS) / HOLD_FILL_MS));
}

export function holdMovedTooFar(
  start: { x: number; y: number },
  now: { x: number; y: number },
  pointerType: string | undefined
): boolean {
  return Math.hypot(now.x - start.x, now.y - start.y) > holdMoveTolerance(pointerType);
}

export function isStretchKind(kind: HoldKind): kind is 'stretch-left' | 'stretch-right' | 'stretch-top' {
  return kind === 'stretch-left' || kind === 'stretch-right' || kind === 'stretch-top';
}
