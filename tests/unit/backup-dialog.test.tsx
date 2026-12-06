import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '../../src/i18n';
import type { BackupContents } from '../../src/backup/libraryBackup';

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
    expect(saveLibraryBackup).toHaveBeenCalledWith('Ovid-бібліотека', expect.any(Function));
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
