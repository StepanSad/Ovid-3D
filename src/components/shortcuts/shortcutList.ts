/**
 * Довідка «Клавіші й жести»: що показуємо і в якому порядку. Підписи — в i18n (shortcuts.items), анімації — в
 * ShortcutDemos.tsx. Тут лише те, що справді працює в програмі (див. обробники клавіш у ReadingDesk3D, BookShelf3D,
 * ReadingTools і жести шафи в useClosetEditing). Клавіші дій, які можна перепризначити, беруться з налаштувань
 * керування (src/controls): тут для них лише типові — на випадок, якщо налаштувань ще немає.
 */
import { bindingParts, type ActionId, type Controls } from '../../controls/controls';

export type ShortcutId =
  | 'flipNext'
  | 'flipPrev'
  | 'dragCorner'
  | 'contents'
  | 'bookmark'
  | 'notes'
  | 'undoNote'
  | 'notesList'
  | 'search'
  | 'searchNext'
  | 'dockToggle'
  | 'zoomBook'
  | 'lookAround'
  | 'closeBook'
  | 'zoomShelf'
  | 'moveBook'
  | 'divider'
  | 'stretch'
  | 'addBook'
  | 'labelSection'
  | 'help'
  | 'fullscreen';

export type MouseAction = 'wheel' | 'wheelClick' | 'drag' | 'hold' | 'click';

/** Одна клавіша (як на клавіатурі; «Space» підписується мовою інтерфейсу) або дія мишею */
export type KeyCap = { key: string } | { mouse: MouseAction };

export interface ShortcutItem {
  id: ShortcutId;
  /** Варіанти (між ними «або»); кожен — сполучення (між клавішами «+») */
  keys: KeyCap[][];
  /** Дії з налаштувань керування, чиї клавіші показує цей рядок (замість keys) */
  actions?: ActionId[];
}

export interface ShortcutGroup {
  id: 'reading' | 'shelf' | 'window';
  items: ShortcutItem[];
}

const k = (...keys: string[]): KeyCap[] => keys.map((key) => ({ key }));
const m = (mouse: MouseAction): KeyCap[] => [{ mouse }];

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    id: 'reading',
    items: [
      { id: 'flipNext', keys: [k('→'), k('Space')], actions: ['flipNext'] },
      { id: 'flipPrev', keys: [k('←')], actions: ['flipPrev'] },
      { id: 'dragCorner', keys: [m('drag')] },
      { id: 'contents', keys: [k('T')], actions: ['contents'] },
      { id: 'bookmark', keys: [k('B')], actions: ['bookmark'] },
      // Літери інструментів (H U X P E) працюють лише після Ctrl+E — про них розповідає опис і сцена
      { id: 'notes', keys: [k('Ctrl', 'E')], actions: ['notes'] },
      { id: 'undoNote', keys: [k('Ctrl', 'Z')], actions: ['undoNote'] },
      { id: 'notesList', keys: [k('L')], actions: ['notesList'] },
      { id: 'search', keys: [k('Ctrl', 'F')], actions: ['search'] },
      { id: 'searchNext', keys: [k('Enter'), k('Shift', 'Enter')] },
      { id: 'dockToggle', keys: [k('↑'), k('↓')], actions: ['dockShow', 'dockHide'] },
      { id: 'zoomBook', keys: [m('wheel')] },
      // Shift — затиснути (чи натиснути — у режимі «перемикати»), колесо — клацнути (вмикає й вимикає)
      { id: 'lookAround', keys: [k('Shift'), m('wheelClick')], actions: ['lookAround'] },
      { id: 'closeBook', keys: [k('Esc')] },
    ],
  },
  {
    id: 'shelf',
    items: [
      { id: 'zoomShelf', keys: [m('wheel')] },
      { id: 'moveBook', keys: [m('drag')] },
      { id: 'divider', keys: [m('hold')] },
      // спершу затиснути (кільце), потім тягнути — одне сполучення
      { id: 'stretch', keys: [[{ mouse: 'hold' }, { mouse: 'drag' }]] },
      { id: 'addBook', keys: [m('click')] },
      { id: 'labelSection', keys: [m('click')] },
    ],
  },
  {
    id: 'window',
    items: [
      { id: 'help', keys: [k('F1')] },
      { id: 'fullscreen', keys: [k('F11')] },
    ],
  },
];

export const ALL_SHORTCUTS: ShortcutItem[] = SHORTCUT_GROUPS.flatMap((g) => g.items);

/** Клавіші рядка за поточними налаштуваннями керування; порожньо — дії не призначено жодної клавіші */
export function keysFor(item: ShortcutItem, controls: Controls): KeyCap[][] {
  if (!item.actions) return item.keys;
  const combos: KeyCap[][] = item.actions.flatMap((id) => controls.bindings[id].map((b) => bindingParts(b).map((key) => ({ key }))));
  if (item.id === 'lookAround' && controls.lookWheel) combos.push([{ mouse: 'wheelClick' }]);
  return combos;
}
