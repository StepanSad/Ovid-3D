import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const saveLibraryBackup = vi.fn();
vi.mock('../../src/backup/saveBackup', () => ({ saveLibraryBackup: (...args: unknown[]) => saveLibraryBackup(...args) }));

import ErrorBoundary from '../../src/components/ErrorBoundary';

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
    expect(saveLibraryBackup).toHaveBeenCalledWith('Ovid-бібліотека');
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
