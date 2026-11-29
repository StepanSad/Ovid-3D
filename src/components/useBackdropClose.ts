import { useRef } from 'react';
import type React from 'react';

/**
 * Закриття модалки клацанням по тлу — лише якщо кнопку миші і натиснули, і відпустили саме на тлі.
 *
 * Браузер шле `click` спільному предкові того, де натиснули, і того, де відпустили. Тож виділення тексту в полі
 * картки, відпущене за її межами, давало `click` на тлі — і модалка закривалась разом із незбереженими змінами.
 */
export function useBackdropClose(onClose: () => void) {
  const pressedOnBackdrop = useRef(false);
  return {
    onMouseDown: (e: React.MouseEvent) => {
      pressedOnBackdrop.current = e.target === e.currentTarget;
    },
    onClick: (e: React.MouseEvent) => {
      const close = pressedOnBackdrop.current && e.target === e.currentTarget;
      pressedOnBackdrop.current = false;
      if (close) onClose();
    },
  };
}
