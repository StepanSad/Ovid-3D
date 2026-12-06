import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '../../src/i18n';
import type { BackupContents } from '../../src/backup/libraryBackup';
import type { WriteState } from '../../src/utils/downloadBlob';

const saveLibraryBackup = vi.fn();
const readBackup = vi.fn();
const planImport = vi.fn();
vi.mock('../../src/backup/saveBackup', () => ({ saveLibraryBackup: (...args: unknown[]) => saveLibraryBackup(...args) }));
vi.mock('../../src/backup/libraryBackup', async (original) => ({
  ...(await original<typeof import('../../src/backup/libraryBackup')>()),
  readBackup: (...args: unknown[]) => readBackup(...args),
  planImport: (...args: unknown[]) => planImport(...args),
}));

import { BackupDialog } from '../../src/components/BackupDialog';
import { BackupError, backupFileName } from '../../src/backup/libraryBackup';
import { PARCEL_EXT } from '../../src/backup/parcel';

const contents = (parcel?: { to: string; withNotes: boolean }) =>
  ({ blob: new Blob(), entries: new Map(), library: { books: [], closet: null, settings: {}, ...(parcel ? { parcel } : {}) } }) as unknown as BackupContents;
const plan = { total: 3, added: 2, newer: 1, same: 0, missing: 0, annotations: 0 };

function open(over: Partial<React.ComponentProps<typeof BackupDialog>> = {}) {
  const props = { open: true, onClose: vi.fn(), onRestore: vi.fn(), reload: vi.fn(), ...over };
  render(
    <I18nProvider>
      <BackupDialog {...props} />
    </I18nProvider>
  );
  return props;
}

const pickFile = () => fireEvent.change(screen.getByTestId('backup-file'), { target: { files: [new File(['x'], 'a.ovbak')] } });

beforeEach(() => {
  localStorage.setItem('ovid_locale', 'uk');
  saveLibraryBackup.mockReset();
  readBackup.mockReset();
  planImport.mockReset();
});
afterEach(() => cleanup());

describe('library backup dialog', () => {
  it('saves the whole library into one file and says how many books went in', async () => {
    saveLibraryBackup.mockResolvedValue({ books: 7, file: 'Ovid-бібліотека.ovbak' });
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти копію' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Копію зібрано (7 книжок) — виберіть, куди зберегти файл.'));
    expect(saveLibraryBackup).toHaveBeenCalledWith('Ovid-бібліотека', expect.any(Function), expect.any(Function));
  });

  describe('what happens to the file after «Зберегти як»', () => {
    const GIB = 1024 * 1024 * 1024;

    /** saveLibraryBackup, що віддає вікну свою «стежку»: тест сам повідомляє, як іде запис файлу */
    async function saveAndWatch() {
      const stop = vi.fn();
      let write!: (w: WriteState) => void;
      saveLibraryBackup.mockImplementation(async (_prefix: string, _progress: unknown, onWrite: (w: WriteState) => void) => {
        write = onWrite;
        return { books: 7, file: 'x.ovbak', stop };
      });
      const props = open();
      fireEvent.click(screen.getByRole('button', { name: 'Зберегти копію' }));
      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Копію зібрано'));
      return { props, stop, write: (w: WriteState) => act(() => write(w)) };
    }

    it('shows how far the writing has got, and where the file ended up', async () => {
      const { write } = await saveAndWatch();
      write({ state: 'writing', received: 1.2 * GIB, total: 4.8 * GIB });
      expect(screen.getByRole('status')).toHaveTextContent('Записую файл… 1,2 ГБ з 4,8 ГБ');
      write({ state: 'written', path: 'D:/Копії/Ovid-бібліотека.ovbak', size: 4.8 * GIB });
      expect(screen.getByRole('status')).toHaveTextContent('Файл збережено (4,8 ГБ).');
      expect(screen.getByTestId('backup-path')).toHaveTextContent('D:/Копії/Ovid-бібліотека.ovbak');
    });

    it('says so when saving was cancelled', async () => {
      const { write } = await saveAndWatch();
      write({ state: 'cancelled' });
      expect(screen.getByRole('status')).toHaveTextContent('Збереження скасовано — файл не записано.');
      expect(screen.queryByTestId('backup-path')).toBeNull();
    });

    it('raises an alert when the file could not be written', async () => {
      const { write } = await saveAndWatch();
      write({ state: 'failed' });
      expect(screen.getByRole('alert')).toHaveTextContent('Файл не вдалося записати — перевірте вільне місце на диску й спробуйте ще раз.');
    });

    it('stops watching the file when the dialog is closed, and shows nothing of it when opened again', async () => {
      const stop = vi.fn();
      let write!: (w: WriteState) => void;
      saveLibraryBackup.mockImplementation(async (_prefix: string, _progress: unknown, onWrite: (w: WriteState) => void) => {
        write = onWrite;
        return { books: 7, file: 'x.ovbak', stop };
      });
      const dialog = (isOpen: boolean) => (
        <I18nProvider>
          <BackupDialog open={isOpen} onClose={vi.fn()} onRestore={vi.fn()} reload={vi.fn()} />
        </I18nProvider>
      );
      const { rerender } = render(dialog(true));
      fireEvent.click(screen.getByRole('button', { name: 'Зберегти копію' }));
      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Копію зібрано'));
      act(() => write({ state: 'writing', received: 10, total: 100 }));
      expect(stop).not.toHaveBeenCalled();

      rerender(dialog(false));
      expect(stop).toHaveBeenCalledTimes(1);
      rerender(dialog(true));
      expect(screen.queryByRole('status')).toBeNull();
      expect(screen.getByRole('button', { name: 'Зберегти копію' })).toBeEnabled();
      expect(stop).toHaveBeenCalledTimes(1);
    });
  });

  it('says how much room is missing when the disk is nearly full, and what to do', async () => {
    const GIB = 1024 * 1024 * 1024;
    saveLibraryBackup.mockRejectedValue(new BackupError('no-space', { free: 3.2 * GIB, need: 6.1 * GIB, drive: 'C:' }));
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти копію' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'На диску C: не вистачає місця — вільно 3,2 ГБ, а для копії потрібно щонайменше 6,1 ГБ. Звільніть місце й спробуйте ще раз.'
      )
    );
  });

  it('shows what a backup will restore first, restores on «Відновити», then restarts when the bookcase came from it', async () => {
    const copy = contents();
    readBackup.mockResolvedValue(copy);
    planImport.mockResolvedValue(plan);
    const props = open();
    (props.onRestore as ReturnType<typeof vi.fn>).mockResolvedValue({ added: 2, updated: 1, closet: true, settings: 0, annotations: 0 });
    pickFile();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('У копії 3 книжки. Нових тут: 2, з новішим місцем читання: 1.'));
    expect(props.onRestore).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Відновити' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Готово: додано книжок — 2, оновлено — 1.'));
    expect(props.onRestore).toHaveBeenCalledWith(copy);
    fireEvent.click(screen.getByRole('button', { name: 'Готово — перезапустити' }));
    expect(props.reload).toHaveBeenCalledTimes(1);
  });

  it('reads a backup dropped on the window straight away; no restart when only books came', async () => {
    readBackup.mockResolvedValue(contents());
    planImport.mockResolvedValue(plan);
    const props = open({ initial: new File(['x'], 'copy.ovbak') });
    (props.onRestore as ReturnType<typeof vi.fn>).mockResolvedValue({ added: 2, updated: 0, closet: false, settings: 0, annotations: 0 });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Відновити' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Відновити' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Готово: додано книжок — 2, оновлено — 0.'));
    fireEvent.click(screen.getByRole('button', { name: 'Закрити' }));
    expect(props.reload).not.toHaveBeenCalled();
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('does not restore a parcel: says it is one and where to open it', async () => {
    readBackup.mockResolvedValue(contents({ to: 'Оля', withNotes: false }));
    open();
    pickFile();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Це посилка з книжками, а не резервна копія — відкрийте її через «?» → «Отримати посилку».'));
    expect(planImport).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Відновити' })).toBeNull();
  });

  it('keeps its own file type, so a backup is not taken for a parcel', () => {
    open();
    expect(screen.getByTestId('backup-file')).toHaveAttribute('accept', '.ovbak');
    expect(PARCEL_EXT).toBe('ovd');
    expect(backupFileName('Копія', new Date(2026, 11, 6))).toBe('Копія-2026-12-06.ovbak');
  });

  it('says when the file is not an Ovid backup', async () => {
    readBackup.mockRejectedValue(new BackupError('not-backup'));
    open();
    pickFile();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Це не копія бібліотеки Ovid.'));
  });
});
