import { useCallback, useEffect, useState } from 'react';
import { UpdateState, UPDATES_UNAVAILABLE } from './updateState';

/**
 * Стан автооновлення + дії над ним. У Electron стан приходить із головного процесу (спершу запитом, далі подіями);
 * поза Electron (браузер під час розробки) він завжди «disabled».
 */
export function useUpdateState() {
  const [state, setState] = useState<UpdateState>(UPDATES_UNAVAILABLE);

  useEffect(() => {
    const api = window.electronAPI;
    if (!api?.getUpdateState) return;
    let alive = true;
    api
      .getUpdateState()
      .then((next) => {
        if (alive && next) setState(next);
      })
      .catch(() => {});
    const unsubscribe = api.onUpdateState?.((next) => {
      if (alive && next) setState(next);
    });
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, []);

  /** Запит повертає свіжий стан; беремо його й напряму, на випадок якщо подія не дійшла. */
  const run = useCallback(async (action: 'checkForUpdates' | 'downloadUpdate') => {
    try {
      const next = await window.electronAPI?.[action]?.();
      if (next) setState(next);
    } catch {
      /* головний процес не відповів: стан лишається попереднім */
    }
  }, []);

  const check = useCallback(() => run('checkForUpdates'), [run]);
  const download = useCallback(() => run('downloadUpdate'), [run]);
  const install = useCallback(() => {
    void window.electronAPI?.installUpdate?.();
  }, []);

  return { state, check, download, install };
}
