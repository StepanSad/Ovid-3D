import { useCallback, useEffect, useState } from 'react';

/**
 * Панель, що сама ховається: видима, коли відкрили книжку (resetKey) чи показали знову (show), і зникає через
 * delayMs. Поки її тримають (миша над нею, відкрите меню), таймер стоїть; відпустили — відлік почався заново.
 */
export function useAutoHide(active: boolean, delayMs: number, resetKey?: unknown) {
  const [visible, setVisible] = useState(true);
  const [held, setHeld] = useState(false);
  /** Кожен показ перезапускає відлік, навіть якщо панель уже видима */
  const [wake, setWake] = useState(0);

  useEffect(() => {
    setVisible(true);
    setHeld(false);
    setWake((n) => n + 1);
  }, [active, resetKey]);

  useEffect(() => {
    if (!active || !visible || held) return;
    const id = window.setTimeout(() => setVisible(false), delayMs);
    return () => window.clearTimeout(id);
  }, [active, visible, held, wake, delayMs]);

  const show = useCallback(() => {
    setVisible(true);
    setWake((n) => n + 1);
  }, []);
  const hide = useCallback(() => {
    setVisible(false);
    setHeld(false);
  }, []);

  return { visible, show, hide, setHeld };
}
