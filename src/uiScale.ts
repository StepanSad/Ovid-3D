/**
 * Масштаб паперових аркушів (довідка, «Що нового», «Про програму», налаштування, картки, шухляди читання) відповідно
 * до вікна. Аркуші зверстано під вікно ~800 px заввишки; на більшому екрані вони ростуть разом із текстом і лінійкою,
 * тож займають ту саму частку вікна, а не стають «міліпіздричними». Значення — CSS-змінні на <html>:
 *   --ui-scale       — масштаб; аркуші беруть його як zoom;
 *   --ui-sheet-rows  — скільки рядків лінійки вміщує найвищий аркуш (його max-height — ціла кількість рядків,
 *                      тож і те, що гортається всередині, зупиняється рівно на лініях).
 *
 * Крок лінійки — 28 px, лінія лежить на 20-му пікселі кроку (там же базова лінія тексту). Масштаб іде кроками по 1/4:
 * тоді і крок, і лінія потрапляють на цілі пікселі екрана, і лінії лишаються чіткими.
 */

/** Крок лінійки на аркушах у масштабі 1 */
export const RULE_PX = 28;
/** Де в кроці лежить лінія — і базова лінія тексту на ній */
export const RULE_LINE_PX = 20;
/** Висота вікна, під яку зверстано аркуші */
const BASE_HEIGHT = 800;
/** Ширина, менше якої аркуші не ростуть (вузьке високе вікно) */
const BASE_WIDTH = 1150;
const MAX_SCALE = 2;
/** Масштаб — кратний 1/4 */
const SCALE_STEPS = 4;
/** Поля оверлею над аркушем і під ним (заголовок вікна й відступи), px вікна */
const SHEET_MARGIN = 68;
/** Найменший аркуш — стільки рядків, хай навіть вікно ще нижче */
const MIN_ROWS = 8;

/** Масштаб аркушів для вікна width × height (CSS-пікселі); ніколи не менше 1 */
export function computeUiScale(width: number, height: number): number {
  if (!(width > 0) || !(height > 0)) return 1;
  const raw = Math.min(height / BASE_HEIGHT, width / BASE_WIDTH);
  const clamped = Math.min(MAX_SCALE, Math.max(1, raw));
  return Math.round(clamped * SCALE_STEPS) / SCALE_STEPS;
}

/** Шухляди читання (пошук, нотатки): місце над доком і під кнопкою «‹», px вікна */
const DRAWER_MARGIN = 190;
const MIN_DRAWER_ROWS = 6;

/** Скільки рядків лінійки вміщує аркуш у вікні заввишки height при масштабі scale */
export function sheetRows(height: number, scale: number): number {
  if (!(height > 0) || !(scale > 0)) return MIN_ROWS;
  return Math.max(MIN_ROWS, Math.floor((height - SHEET_MARGIN) / (RULE_PX * scale)));
}

/** Скільки рядків лінійки вміщує шухляда читання (--ui-drawer-rows) */
export function drawerRows(height: number, scale: number): number {
  if (!(height > 0) || !(scale > 0)) return MIN_DRAWER_ROWS;
  return Math.max(MIN_DRAWER_ROWS, Math.floor((height - DRAWER_MARGIN) / (RULE_PX * scale)));
}

/** Ставить --ui-scale, --ui-sheet-rows і --ui-drawer-rows і стежить за розміром вікна; повертає, як перестати */
export function startUiScale(win: Window = window): () => void {
  const apply = () => {
    const scale = computeUiScale(win.innerWidth, win.innerHeight);
    const style = win.document.documentElement.style;
    style.setProperty('--ui-scale', String(scale));
    style.setProperty('--ui-sheet-rows', String(sheetRows(win.innerHeight, scale)));
    style.setProperty('--ui-drawer-rows', String(drawerRows(win.innerHeight, scale)));
  };
  apply();
  win.addEventListener('resize', apply);
  return () => win.removeEventListener('resize', apply);
}

/**
 * Chromium до 128 (Electron 30 — 124) віддає getBoundingClientRect елемента під CSS zoom поділеним на цей zoom;
 * новіший — справжні пікселі екрана. Перевіряємо раз пробним елементом.
 */
let rectsIgnoreZoom: boolean | undefined;
function rectsAreUnzoomed(doc: Document): boolean {
  if (rectsIgnoreZoom !== undefined) return rectsIgnoreZoom;
  const probe = doc.createElement('div');
  probe.style.cssText = 'position:fixed;left:0;top:0;width:10px;height:10px;zoom:2;visibility:hidden;pointer-events:none';
  doc.body.appendChild(probe);
  const width = probe.getBoundingClientRect().width;
  probe.remove();
  // 10 — старий zoom (числа поділено), 20 — новий; 0 — розмітки ще немає (jsdom): нічого не виправляємо
  rectsIgnoreZoom = width > 5 && width < 15;
  return rectsIgnoreZoom;
}

/** Сумарний CSS zoom елемента й усіх предків */
function effectiveZoom(el: Element): number {
  const view = el.ownerDocument.defaultView;
  let zoom = 1;
  for (let node: Element | null = el; node && view; node = node.parentElement) {
    const z = parseFloat(view.getComputedStyle(node).getPropertyValue('zoom'));
    if (z > 0) zoom *= z;
  }
  return zoom;
}

/** Прямокутник елемента в пікселях вікна — однаково і в старому, і в новому zoom Chromium */
export function screenRect(el: Element): DOMRect {
  const r = el.getBoundingClientRect();
  if (!rectsAreUnzoomed(el.ownerDocument)) return r;
  const z = effectiveZoom(el);
  return z === 1 ? r : new DOMRect(r.x * z, r.y * z, r.width * z, r.height * z);
}

/** Для тестів: забути, як цей браузер рахує zoom */
export function resetZoomProbe(): void {
  rectsIgnoreZoom = undefined;
}
