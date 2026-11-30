/**
 * Керування читанням — які клавіші що роблять, як налаштування керування в грі: кожну дію можна перепризначити
 * (до двох клавіш на дію), огляд книжки — тримати клавішу чи перемикати, вмикати кліком колесом, з крутінням камери
 * чи без. Зберігається в localStorage; обробники клавіш беруть поточне через getControls() у мить натискання,
 * підписи (довідка F1, підказки доку) — через useControls().
 */
import { useSyncExternalStore } from 'react';

export type ActionId =
  | 'flipNext'
  | 'flipPrev'
  | 'contents'
  | 'bookmark'
  | 'search'
  | 'notes'
  | 'undoNote'
  | 'notesList'
  | 'dockShow'
  | 'dockHide'
  | 'lookAround'
  | 'toolHighlight'
  | 'toolUnderline'
  | 'toolStrike'
  | 'toolNote'
  | 'toolPen'
  | 'toolEraser';

/** Дії читання — у порядку, як у налаштуваннях */
export const READING_ACTIONS: ActionId[] = [
  'flipNext',
  'flipPrev',
  'contents',
  'bookmark',
  'search',
  'notes',
  'undoNote',
  'notesList',
  'dockShow',
  'dockHide',
  'lookAround',
];
/** Інструменти нотаток: працюють лише в режимі нотаток (після клавіші дії «notes») */
export const TOOL_ACTIONS: ActionId[] = ['toolHighlight', 'toolUnderline', 'toolStrike', 'toolNote', 'toolPen', 'toolEraser'];
export const ALL_ACTIONS: ActionId[] = [...READING_ACTIONS, ...TOOL_ACTIONS];

/** Дії, які тримають (а не натискають): лише їм можна призначити сам модифікатор (Shift, Ctrl, Alt) */
export const HOLDABLE_ACTIONS: ActionId[] = ['lookAround'];

/** Скільки клавіш може мати одна дія: основна й додаткова */
export const MAX_BINDINGS = 2;

/**
 * Клавіша: code — фізична клавіша (e.code), тож працює в будь-якій розкладці; модифікатори — точно як натиснуто.
 * Сам модифікатор (Shift, Control, Alt) записується назвою e.key: лівий і правий тоді однакові.
 */
export interface KeyBinding {
  code: string;
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
}

export type LookMode = 'hold' | 'toggle';

export interface Controls {
  bindings: Record<ActionId, KeyBinding[]>;
  /** Огляд книжки: тримати клавішу — чи натиснути раз, щоб увімкнути, ще раз — вимкнути */
  lookMode: LookMode;
  /** Клік колесом теж вмикає й вимикає огляд */
  lookWheel: boolean;
  /** Камера під час огляду ще й повертається. Декому від цього крутиться в голові, тож типово лише зсув по x і y. */
  lookRotate: boolean;
}

const key = (code: string, mods: Omit<KeyBinding, 'code'> = {}): KeyBinding => ({ code, ...mods });

export const DEFAULT_CONTROLS: Controls = {
  bindings: {
    flipNext: [key('ArrowRight'), key('Space')],
    flipPrev: [key('ArrowLeft')],
    contents: [key('KeyT')],
    bookmark: [key('KeyB')],
    search: [key('KeyF', { ctrl: true })],
    notes: [key('KeyE', { ctrl: true })],
    undoNote: [key('KeyZ', { ctrl: true })],
    notesList: [key('KeyL')],
    dockShow: [key('ArrowUp')],
    dockHide: [key('ArrowDown')],
    lookAround: [key('Shift')],
    toolHighlight: [key('KeyH')],
    toolUnderline: [key('KeyU')],
    toolStrike: [key('KeyX')],
    toolNote: [key('KeyN')],
    toolPen: [key('KeyP')],
    toolEraser: [key('KeyE')],
  },
  lookMode: 'hold',
  lookWheel: true,
  lookRotate: false,
};

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt']);
/** Модифікатори, які самі по собі не призначаються (Win/⌘, AltGr) */
const IGNORED_KEYS = new Set(['Meta', 'AltGraph', 'OS']);

/** Не призначаються: Esc скасовує й закриває, F1 — довідка, F11 — повний екран, Tab — фокус, Win, меню */
const RESERVED_CODES = new Set(['Escape', 'F1', 'F11', 'Tab', 'MetaLeft', 'MetaRight', 'ContextMenu', 'CapsLock']);

export const isModifierOnly = (b: KeyBinding): boolean => MODIFIER_KEYS.has(b.code);
export const isReserved = (b: KeyBinding): boolean => RESERVED_CODES.has(b.code);

/** Те, що треба знати про натискання (KeyboardEvent чи його подоба в тестах) */
export interface KeyPress {
  code: string;
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/** Чи натиснута клавіша — саме ця прив'язка (модифікатори мусять збігатися точно) */
export function matchesBinding(e: KeyPress, b: KeyBinding): boolean {
  if (isModifierOnly(b)) return e.key === b.code;
  return e.code === b.code && (e.ctrlKey || e.metaKey) === !!b.ctrl && e.altKey === !!b.alt && e.shiftKey === !!b.shift;
}

/**
 * Чи це відпускання клавіші, яку тримали (огляд у режимі «утримувати»): її основної клавіші чи будь-якого з її
 * модифікаторів — у якому б порядку їх не відпускали, огляд не «залипне»
 */
export function releasesBinding(e: KeyPress, b: KeyBinding): boolean {
  if (isModifierOnly(b)) return e.key === b.code;
  return (
    e.code === b.code ||
    (!!b.ctrl && (e.key === 'Control' || e.key === 'Meta')) ||
    (!!b.alt && e.key === 'Alt') ||
    (!!b.shift && e.key === 'Shift')
  );
}

/** Чи натискання запускає дію (за поточними налаштуваннями) */
export function isAction(e: KeyPress, id: ActionId, controls: Controls = getControls()): boolean {
  return controls.bindings[id].some((b) => matchesBinding(e, b));
}

export const sameBinding = (a: KeyBinding, b: KeyBinding): boolean =>
  a.code === b.code && !!a.ctrl === !!b.ctrl && !!a.alt === !!b.alt && !!a.shift === !!b.shift;

const NAMED_KEYS: Record<string, string> = {
  ArrowRight: '→',
  ArrowLeft: '←',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Enter: 'Enter',
  NumpadEnter: 'Num Enter',
  Backspace: 'Backspace',
  Delete: 'Del',
  Insert: 'Ins',
  Home: 'Home',
  End: 'End',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Backslash: '\\',
  IntlBackslash: '\\',
  Comma: ',',
  Period: '.',
  Slash: '/',
  NumpadAdd: 'Num +',
  NumpadSubtract: 'Num −',
  NumpadMultiply: 'Num *',
  NumpadDivide: 'Num /',
  NumpadDecimal: 'Num .',
  Control: 'Ctrl',
  Shift: 'Shift',
  Alt: 'Alt',
};

/** Підпис клавіші: «B», «→», «Num 5», «F4»; Space — мовою інтерфейсу */
export function keyName(code: string, spaceLabel = 'Space'): string {
  if (code === 'Space') return spaceLabel;
  if (NAMED_KEYS[code]) return NAMED_KEYS[code];
  let m = /^Key([A-Z])$/.exec(code);
  if (m) return m[1];
  m = /^Digit(\d)$/.exec(code);
  if (m) return m[1];
  m = /^Numpad(\d)$/.exec(code);
  if (m) return `Num ${m[1]}`;
  return code;
}

/** Частини підпису: ['Ctrl', 'E'] — для клавіш-«ковпачків» */
export function bindingParts(b: KeyBinding, spaceLabel?: string): string[] {
  const parts: string[] = [];
  if (!isModifierOnly(b)) {
    if (b.ctrl) parts.push('Ctrl');
    if (b.alt) parts.push('Alt');
    if (b.shift) parts.push('Shift');
  }
  parts.push(keyName(b.code, spaceLabel));
  return parts;
}

export const bindingLabel = (b: KeyBinding, spaceLabel?: string): string => bindingParts(b, spaceLabel).join('+');

/** Підпис дії для підказок — її перша клавіша ('' — не призначено) */
export function actionLabel(controls: Controls, id: ActionId, spaceLabel?: string): string {
  const first = controls.bindings[id][0];
  return first ? bindingLabel(first, spaceLabel) : '';
}

/** Підписи для описів у довідці: дія → її клавіші (кілька — через « / »), і як налаштовано огляд книжки */
export type GuideKeys = Record<ActionId, string> & { lookToggle: boolean; lookWheel: boolean; lookRotate: boolean };

/**
 * Підписи клавіш для описів довідки. mark — як позначити кожну клавішу (довідка обгортає їх у «[…]», щоб показати
 * «ковпачками»); дія без клавіші отримує unassigned як є.
 */
export function guideKeys(controls: Controls, spaceLabel: string, unassigned: string, mark: (label: string) => string = (l) => l): GuideKeys {
  const out = {} as GuideKeys;
  for (const id of ALL_ACTIONS) {
    const labels = controls.bindings[id].map((b) => mark(bindingLabel(b, spaceLabel)));
    out[id] = labels.length > 0 ? labels.join(' / ') : unassigned;
  }
  out.lookToggle = controls.lookMode === 'toggle';
  out.lookWheel = controls.lookWheel;
  out.lookRotate = controls.lookRotate;
  return out;
}

/** Запис клавіші: натиснули модифікатор — його ще можна призначити сам по собі (коли відпустять, нічого не додавши) */
export function modifierBinding(e: KeyPress): KeyBinding | null {
  return MODIFIER_KEYS.has(e.key) ? { code: e.key } : null;
}

/** Запис клавіші: звичайна клавіша з модифікаторами, що саме затиснуті; null — модифікатор чи невідома клавіша */
export function bindingFromKeyDown(e: KeyPress): KeyBinding | null {
  if (MODIFIER_KEYS.has(e.key) || IGNORED_KEYS.has(e.key) || !e.code) return null;
  const b: KeyBinding = { code: e.code };
  if (e.ctrlKey || e.metaKey) b.ctrl = true;
  if (e.altKey) b.alt = true;
  if (e.shiftKey) b.shift = true;
  return b;
}

/**
 * Призначити клавішу дії в слот (0 — основна, 1 — додаткова). Якщо клавіша була в іншої дії — звідти її знято;
 * displaced — з якої. Та сама клавіша двічі в одній дії не повторюється.
 */
export function assignBinding(
  controls: Controls,
  id: ActionId,
  slot: number,
  b: KeyBinding
): { controls: Controls; displaced: ActionId | null } {
  let displaced: ActionId | null = null;
  const bindings = { ...controls.bindings };
  for (const other of ALL_ACTIONS) {
    if (other === id || !bindings[other].some((x) => sameBinding(x, b))) continue;
    bindings[other] = bindings[other].filter((x) => !sameBinding(x, b));
    displaced = other;
  }
  const own = bindings[id].filter((x, i) => i !== slot && !sameBinding(x, b));
  own.splice(Math.min(Math.max(slot, 0), own.length), 0, { ...b });
  bindings[id] = own.slice(0, MAX_BINDINGS);
  return { controls: { ...controls, bindings }, displaced };
}

/** Прибрати клавішу зі слота */
export function clearBinding(controls: Controls, id: ActionId, slot: number): Controls {
  return { ...controls, bindings: { ...controls.bindings, [id]: controls.bindings[id].filter((_, i) => i !== slot) } };
}

const cloneDefaults = (): Controls => ({
  ...DEFAULT_CONTROLS,
  bindings: Object.fromEntries(ALL_ACTIONS.map((id) => [id, DEFAULT_CONTROLS.bindings[id].map((b) => ({ ...b }))])) as Record<
    ActionId,
    KeyBinding[]
  >,
});

const isBindingLike = (v: unknown): v is KeyBinding =>
  !!v && typeof v === 'object' && typeof (v as KeyBinding).code === 'string' && (v as KeyBinding).code.length > 0;

const normalize = (b: KeyBinding): KeyBinding => {
  const n: KeyBinding = { code: b.code };
  if (b.ctrl === true) n.ctrl = true;
  if (b.alt === true) n.alt = true;
  if (b.shift === true) n.shift = true;
  return n;
};

/**
 * Налаштування зі сховища. Чого немає (нова дія в новій версії, зіпсований запис) — типове; свідомо прибрана
 * клавіша (порожній список) так і лишається.
 */
export function parseControls(raw: string | null): Controls {
  const defaults = cloneDefaults();
  if (!raw) return defaults;
  let data: Partial<Controls> & { bindings?: Partial<Record<ActionId, unknown>> };
  try {
    data = JSON.parse(raw);
  } catch {
    return defaults;
  }
  if (!data || typeof data !== 'object') return defaults;
  const bindings = { ...defaults.bindings };
  for (const id of ALL_ACTIONS) {
    const list = data.bindings?.[id];
    if (Array.isArray(list)) bindings[id] = list.filter(isBindingLike).map(normalize).slice(0, MAX_BINDINGS);
  }
  return {
    bindings,
    lookMode: data.lookMode === 'toggle' ? 'toggle' : 'hold',
    lookWheel: typeof data.lookWheel === 'boolean' ? data.lookWheel : defaults.lookWheel,
    lookRotate: typeof data.lookRotate === 'boolean' ? data.lookRotate : defaults.lookRotate,
  };
}

export const serializeControls = (controls: Controls): string => JSON.stringify({ v: 1, ...controls });

/** Ключ у localStorage (його бере й резервна копія бібліотеки) */
export const CONTROLS_KEY = 'ovid_controls';

let current: Controls | null = null;
const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Поточні налаштування (раз прочитані зі сховища) */
export function getControls(): Controls {
  if (!current) {
    let raw: string | null = null;
    try {
      raw = storage()?.getItem(CONTROLS_KEY) ?? null;
    } catch {
      /* сховище недоступне — типові */
    }
    current = parseControls(raw);
  }
  return current;
}

/** Зберегти й сповістити підписників (довідку, док, діалог) */
export function setControls(next: Controls): void {
  current = next;
  try {
    storage()?.setItem(CONTROLS_KEY, serializeControls(next));
  } catch {
    /* без сховища діє до перезапуску */
  }
  listeners.forEach((l) => l());
}

export const defaultControls = (): Controls => cloneDefaults();

export function subscribeControls(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Поточні налаштування в компоненті; перемальовує, коли їх змінили */
export function useControls(): Controls {
  return useSyncExternalStore(subscribeControls, getControls, getControls);
}

/** Для тестів: забути прочитане (наступний getControls знову прочитає сховище) */
export function forgetControls(): void {
  current = null;
}
