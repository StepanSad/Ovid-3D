/**
 * «Що нового» цієї версії: показується один раз — при першому запуску оновленої програми. Підписи — в i18n
 * (whatsNew.items), сцени — ті самі, що в довідці клавіш (ShortcutDemos.tsx).
 */
import type { DemoId } from '../shortcuts/ShortcutDemos';

/** Версія, до якої цей список змін */
export const WHATS_NEW_VERSION = '1.3.0';

/** localStorage: остання версія, чиї зміни людина вже бачила */
export const WHATS_NEW_SEEN_KEY = 'ovid_whats_new_seen';

export type WhatsNewId = 'search' | 'dock' | 'guide' | 'steel' | 'editCard' | 'tKey';

export interface WhatsNewGroup {
  id: 'new' | 'fixed';
  items: { id: WhatsNewId; demo: DemoId }[];
}

export const WHATS_NEW: WhatsNewGroup[] = [
  {
    id: 'new',
    items: [
      { id: 'search', demo: 'search' },
      { id: 'dock', demo: 'dockToggle' },
      { id: 'guide', demo: 'help' },
    ],
  },
  {
    id: 'fixed',
    items: [
      { id: 'steel', demo: 'steel' },
      { id: 'editCard', demo: 'editCard' },
      { id: 'tKey', demo: 'contents' },
    ],
  },
];

/**
 * Що робити на старті. Бачив цю версію — нічого. Інакше показуємо лише тому, хто вже користувався програмою
 * (є книжки): новій людині «що нового» ні до чого. Версію запам'ятовуємо в обох випадках, щоб це було одноразово.
 */
export function whatsNewOnStart(seen: string | null, hasBooks: boolean): { show: boolean; markSeen: boolean } {
  if (seen === WHATS_NEW_VERSION) return { show: false, markSeen: false };
  return { show: hasBooks, markSeen: true };
}
