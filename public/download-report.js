// Звіт про запис файлу, який користувач зберігає з вікна (копія бібліотеки, посилка). Велика копія пишеться хвилину,
// а диск може виявитися повним — без звіту вікно цього не знало б. Головний процес стежить за завантаженням і
// переказує вікну, що з ним сталося: почалося (є вікно «Зберегти як»), іде, завершилося, скасоване чи перерване.
'use strict';

/** Не частіше, ніж раз на стільки мілісекунд повідомляємо про хід запису (кінець — завжди) */
const MIN_INTERVAL_MS = 250;
const CHANNEL = 'download-state';

/**
 * @param {{ on: (event: string, listener: (...args: any[]) => void) => unknown }} session сесія головного вікна
 * @param {{ channel?: string, now?: () => number }} [options]
 */
function reportDownloads(session, options = {}) {
  const channel = options.channel || CHANNEL;
  const now = options.now || Date.now;
  let seq = 0;
  session.on('will-download', (_event, item, webContents) => {
    // номер потрібен вікну, щоб відрізнити свій файл від іншого, що ще дописується (посилка й копія поспіль)
    const id = ++seq;
    const send = (state) => {
      if (!webContents || webContents.isDestroyed()) return;
      webContents.send(channel, {
        id,
        state,
        name: item.getFilename(),
        path: item.getSavePath(),
        received: item.getReceivedBytes(),
        total: item.getTotalBytes(),
      });
    };
    send('started');
    let last = -Infinity;
    item.on('updated', (_e, state) => {
      // перерване, яке ще можна поновити, стане видно з done
      if (state !== 'progressing') return;
      const t = now();
      if (t - last < MIN_INTERVAL_MS) return;
      last = t;
      send('progressing');
    });
    item.once('done', (_e, state) => send(state));
  });
}

module.exports = { reportDownloads, MIN_INTERVAL_MS, CHANNEL };
