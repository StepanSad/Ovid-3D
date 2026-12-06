import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const saveLibraryBackup = vi.fn();
vi.mock('../../src/backup/saveBackup', () => ({ saveLibraryBackup: (...args: unknown[]) => saveLibraryBackup(...args) }));

import ErrorBoundary from '../../src/components/ErrorBoundary';
import { BackupError } from '../../src/backup/libraryBackup';
import type { WriteState } from '../../src/utils/downloadBlob';

function Broken(): React.ReactElement {
  throw new Error('полиця впала');
}

beforeEach(() => {
  localStorage.setItem('ovid_locale', 'uk');
  saveLibraryBackup.mockReset();
  // React і сам пише про спійману помилку — у виводі тестів це зайве
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('error screen', () => {
  it('shows what happens, restarts, and saves the library even when the shelf cannot draw', async () => {
    saveLibraryBackup.mockResolvedValue({ books: 3, file: 'x.ovd' });
    const reload = vi.fn();
    render(
      <ErrorBoundary reload={reload}>
        <Broken />
      </ErrorBoundary>
    );
    const screenBox = screen.getByRole('alertdialog');
    expect(screenBox).toHaveTextContent('Щось пішло не так');
    expect(screenBox).toHaveTextContent('Книжки на місці');
    expect(screenBox).toHaveTextContent('полиця впала');
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти резервну копію' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Копію зібрано (3 книжки)'));
    expect(saveLibraryBackup).toHaveBeenCalledWith('Ovid-бібліотека', undefined, expect.any(Function));
    fireEvent.click(screen.getByRole('button', { name: 'Перезапустити' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('says when the backup could not be saved', async () => {
    saveLibraryBackup.mockRejectedValue(new Error('диск повний'));
    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти резервну копію' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Не вдалося: диск повний'));
  });

  it('says how much room is missing when the disk is nearly full', async () => {
    const GIB = 1024 * 1024 * 1024;
    saveLibraryBackup.mockRejectedValue(new BackupError('no-space', { free: 0.4 * GIB, need: GIB, drive: 'C:' }));
    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти резервну копію' }));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('На диску C: не вистачає місця — вільно 410 МБ, а для копії потрібно щонайменше 1,0 ГБ.')
    );
  });

  it('tells where the file went, or that it could not be written, and stops watching when it goes away', async () => {
    const stop = vi.fn();
    let write!: (w: WriteState) => void;
    saveLibraryBackup.mockImplementation(async (_prefix: string, _progress: unknown, onWrite: (w: WriteState) => void) => {
      write = onWrite;
      return { books: 3, file: 'x.ovbak', stop };
    });
    const { unmount } = render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти резервну копію' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Копію зібрано (3 книжки)'));
    act(() => write({ state: 'written', path: 'D:/Копії/x.ovbak', size: 2 * 1024 * 1024 }));
    expect(screen.getByRole('status')).toHaveTextContent('Файл збережено (2 МБ).');
    expect(screen.getByText('D:/Копії/x.ovbak')).toBeInTheDocument();
    act(() => write({ state: 'failed' }));
    expect(screen.getByRole('status')).toHaveTextContent('Файл не вдалося записати');
    expect(screen.getByRole('status')).toHaveClass('backup-error');
    unmount();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('stays out of the way while nothing is broken', () => {
    render(
      <ErrorBoundary>
        <p>полиця</p>
      </ErrorBoundary>
    );
    expect(screen.getByText('полиця')).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});
