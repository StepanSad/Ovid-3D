import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';

// public/download-report.js — звичайний CommonJS-модуль: головний процес Electron підключає його через require().
const nodeRequire = createRequire(import.meta.url);
const { reportDownloads, MIN_INTERVAL_MS, CHANNEL } = nodeRequire('../../public/download-report.js') as {
  reportDownloads: (session: unknown, options?: { channel?: string; now?: () => number }) => void;
  MIN_INTERVAL_MS: number;
  CHANNEL: string;
};

/** Завантаження в мініатюрі: ті самі події й геттери, що й справжній DownloadItem */
function fakeItem() {
  const item = new EventEmitter() as EventEmitter & Record<string, any>;
  const data = { name: 'Ovid-бібліотека-2026-12-06.ovbak', path: '', received: 0, total: 5000 };
  item.getFilename = () => data.name;
  item.getSavePath = () => data.path;
  item.getReceivedBytes = () => data.received;
  item.getTotalBytes = () => data.total;
  item.data = data;
  return item;
}

function fakeWindow() {
  const sent: Array<{ channel: string; payload: any }> = [];
  const webContents = { isDestroyed: vi.fn(() => false), send: vi.fn((channel: string, payload: unknown) => sent.push({ channel, payload })) };
  return { webContents, sent };
}

function setup(now = () => 0) {
  const session = new EventEmitter();
  reportDownloads(session, { now });
  const start = (item: ReturnType<typeof fakeItem>, win: ReturnType<typeof fakeWindow>) => session.emit('will-download', {}, item, win.webContents);
  return { session, start };
}

describe('report on the file the user is saving', () => {
  it('tells the window: started, progressing, completed — with the file name, place and numbers', () => {
    let t = 0;
    const { start } = setup(() => t);
    const item = fakeItem();
    const win = fakeWindow();
    start(item, win);
    expect(win.sent).toHaveLength(1);
    expect(win.sent[0].channel).toBe(CHANNEL);
    expect(win.sent[0].payload).toMatchObject({ id: 1, state: 'started', name: 'Ovid-бібліотека-2026-12-06.ovbak', path: '', total: 5000 });

    // користувач вибрав місце, пішов запис
    item.data.path = 'D:/Копії/x.ovbak';
    item.data.received = 2000;
    t = 1000;
    item.emit('updated', {}, 'progressing');
    expect(win.sent[1].payload).toMatchObject({ id: 1, state: 'progressing', path: 'D:/Копії/x.ovbak', received: 2000, total: 5000 });

    item.data.received = 5000;
    item.emit('done', {}, 'completed');
    expect(win.sent[2].payload).toMatchObject({ id: 1, state: 'completed', path: 'D:/Копії/x.ovbak', received: 5000 });
    expect(win.sent).toHaveLength(3);
  });

  it('does not flood the window: progress at most every quarter of a second, but the end always comes', () => {
    let t = 1000;
    const { start } = setup(() => t);
    const item = fakeItem();
    const win = fakeWindow();
    start(item, win);
    for (let i = 0; i < 50; i++) {
      t += 10;
      item.data.received = i * 100;
      item.emit('updated', {}, 'progressing');
    }
    // за 500 мс — перше повідомлення одразу й ще одне через чверть секунди
    expect(win.sent.map((m) => m.payload.state)).toEqual(['started', 'progressing', 'progressing']);
    expect(MIN_INTERVAL_MS).toBe(250);
    item.emit('done', {}, 'completed');
    expect(win.sent[win.sent.length - 1].payload.state).toBe('completed');
  });

  it('passes on a cancelled and an interrupted file, and ignores an interruption that may still recover', () => {
    const { start } = setup();
    const cancelled = fakeItem();
    const win1 = fakeWindow();
    start(cancelled, win1);
    cancelled.emit('done', {}, 'cancelled');
    expect(win1.sent.map((m) => m.payload.state)).toEqual(['started', 'cancelled']);

    const interrupted = fakeItem();
    const win2 = fakeWindow();
    start(interrupted, win2);
    interrupted.emit('updated', {}, 'interrupted'); // ще може поновитись — вердикт буде з done
    interrupted.emit('done', {}, 'interrupted');
    expect(win2.sent.map((m) => m.payload.state)).toEqual(['started', 'interrupted']);
  });

  it('numbers the downloads, so the window can tell its own file from one still being written', () => {
    const { start } = setup();
    const first = fakeItem();
    const second = fakeItem();
    const win = fakeWindow();
    start(first, win);
    start(second, win);
    first.emit('done', {}, 'completed');
    expect(win.sent.map((m) => [m.payload.id, m.payload.state])).toEqual([
      [1, 'started'],
      [2, 'started'],
      [1, 'completed'],
    ]);
  });

  it('says nothing to a window that is already gone', () => {
    const { start } = setup();
    const item = fakeItem();
    const win = fakeWindow();
    start(item, win);
    win.webContents.isDestroyed.mockReturnValue(true);
    item.emit('updated', {}, 'progressing');
    item.emit('done', {}, 'completed');
    expect(win.sent).toHaveLength(1);
  });
});
