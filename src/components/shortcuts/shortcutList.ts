/**
 * Довідка «Клавіші й жести»: що показуємо і в якому порядку. Підписи — в i18n (shortcuts.items), анімації — в
 * ShortcutDemos.tsx. Тут лише те, що справді працює в програмі (див. обробники клавіш у ReadingDesk3D, BookShelf3D,
 * ReadingTools і жести шафи в useClosetEditing).
 */

export type ShortcutId =
  | 'flipNext'
  | 'flipPrev'
  | 'dragCorner'
  | 'contents'
  | 'search'
  | 'searchNext'
  | 'dockToggle'
  | 'zoomBook'
  | 'closeBook'
  | 'zoomShelf'
  | 'moveBook'
  | 'divider'
  | 'stretch'
  | 'addBook'
  | 'labelSection'
  | 'help'
  | 'fullscreen';

export type MouseAction = 'wheel' | 'drag' | 'hold' | 'click';

/** Одна клавіша (як на клавіатурі; «Space» підписується мовою інтерфейсу) або дія мишею */
export type KeyCap = { key: string } | { mouse: MouseAction };

export interface ShortcutItem {
  id: ShortcutId;
  /** Варіанти (між ними «або»); кожен — сполучення (між клавішами «+») */
  keys: KeyCap[][];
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
      { id: 'flipNext', keys: [k('→'), k('Space')] },
      { id: 'flipPrev', keys: [k('←')] },
      { id: 'dragCorner', keys: [m('drag')] },
      { id: 'contents', keys: [k('T')] },
      { id: 'search', keys: [k('Ctrl', 'F')] },
      { id: 'searchNext', keys: [k('Enter'), k('Shift', 'Enter')] },
      { id: 'dockToggle', keys: [k('↑'), k('↓')] },
      { id: 'zoomBook', keys: [m('wheel')] },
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
