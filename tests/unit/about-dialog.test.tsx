import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AboutDialog } from '../../src/components/AboutDialog';
import { I18nProvider } from '../../src/i18n';
import { LICENSE_TEXT } from '../../src/about/licenseText';
import { licenseParagraphs } from '../../src/about/aboutInfo';

const win = window as unknown as { electronAPI?: unknown };
const INFO = { version: '1.2.3', electron: '30.5.1', chrome: '124.0.6367.243', platform: 'win32', arch: 'x64' };

/** Рендерить діалог і чекає, поки версія підвантажиться (щоб оновлення стану не вийшли за межі act). */
async function renderDialog(open = true, onClose: () => void = vi.fn()) {
  const utils = render(
    <I18nProvider>
      <AboutDialog open={open} onClose={onClose} />
    </I18nProvider>
  );
  if (open) {
    await waitFor(() => expect(screen.getByTestId('about-version')).not.toHaveTextContent('…'));
  }
  return { onClose, ...utils };
}

beforeEach(() => {
  localStorage.setItem('ovid_locale', 'uk');
  win.electronAPI = { getAppInfo: vi.fn().mockResolvedValue(INFO), openExternal: vi.fn().mockResolvedValue(true) };
});

afterEach(() => {
  cleanup();
  delete win.electronAPI;
  vi.restoreAllMocks();
});

describe('AboutDialog', () => {
  it('renders nothing while closed', async () => {
    const { container } = await renderDialog(false);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the program, its version, the developer, the original project and its license', async () => {
    await renderDialog();
    expect(screen.getByRole('dialog', { name: /ПРО ПРОГРАМУ/ })).toBeInTheDocument();
    expect(screen.getByTestId('about-version')).toHaveTextContent('1.2.3');
    expect(screen.getByText('Ovid Reader')).toBeInTheDocument();
    expect(screen.getByText('Electron 30.5.1 · Chromium 124.0.6367.243 · Windows x64')).toBeInTheDocument();
    expect(screen.getByText('Stepanaske')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '@stepanaske' })).toHaveAttribute('href', 'https://t.me/stepanaske');
    expect(screen.getByRole('link', { name: /OVID · GabrielDrapor\/ovid/ })).toHaveAttribute(
      'href',
      'https://github.com/GabrielDrapor/ovid'
    );
    expect(screen.getByText(/MIT · Copyright \(c\) 2025 Ovid Contributors/)).toBeInTheDocument();
  });

  it('shows “dev” as the version outside Electron', async () => {
    delete win.electronAPI;
    await renderDialog();
    expect(screen.getByTestId('about-version')).toHaveTextContent('dev');
  });

  it('opens links through the main process instead of navigating the window', async () => {
    await renderDialog();
    const openExternal = (win.electronAPI as { openExternal: ReturnType<typeof vi.fn> }).openExternal;
    const notPrevented = fireEvent.click(screen.getByRole('link', { name: '@stepanaske' }));
    expect(notPrevented).toBe(false); // preventDefault was called: the window itself does not navigate
    await waitFor(() => expect(openExternal).toHaveBeenCalledWith('https://t.me/stepanaske'));
    fireEvent.click(screen.getByRole('link', { name: /OVID · GabrielDrapor\/ovid/ }));
    await waitFor(() => expect(openExternal).toHaveBeenCalledWith('https://github.com/GabrielDrapor/ovid'));
  });

  it('shows and hides the full text of the original license', async () => {
    await renderDialog();
    expect(screen.queryByTestId('about-license')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Показати текст ліцензії' }));
    // абзаци ліцензії = її слова без змін (рядки, зламані на 80 колонках, склеєно в абзаци)
    const shown = Array.from(screen.getByTestId('about-license').querySelectorAll('p')).map((p) => p.textContent);
    expect(shown).toEqual(licenseParagraphs(LICENSE_TEXT));
    expect(shown.join(' ')).toBe(LICENSE_TEXT.replace(/\s+/g, ' ').trim());
    fireEvent.click(screen.getByRole('button', { name: 'Сховати текст ліцензії' }));
    expect(screen.queryByTestId('about-license')).not.toBeInTheDocument();
  });

  it('closes on Escape, on the close button and on a click beside the sheet, but not on a click inside it', async () => {
    const { onClose } = await renderDialog();
    const dialog = screen.getByRole('dialog');

    fireEvent.click(dialog);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Закрити' }));
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.mouseDown(dialog.parentElement as HTMLElement);
    fireEvent.click(dialog.parentElement as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('reopens «Що нового» of this version for those who missed it', async () => {
    const onShowWhatsNew = vi.fn();
    render(
      <I18nProvider>
        <AboutDialog open onClose={vi.fn()} onShowWhatsNew={onShowWhatsNew} />
      </I18nProvider>
    );
    await waitFor(() => expect(screen.getByTestId('about-version')).not.toHaveTextContent('…'));
    fireEvent.click(screen.getByRole('button', { name: /Що нового у версії/ }));
    expect(onShowWhatsNew).toHaveBeenCalledTimes(1);
  });

  it('stays open when a text selection starts inside the sheet and is released on the backdrop', async () => {
    const { onClose } = await renderDialog();
    const overlay = screen.getByRole('dialog').parentElement as HTMLElement;

    // Натиснули на тексті картки, відпустили за нею: браузер шле click спільному предкові — тлу
    fireEvent.mouseDown(screen.getByTestId('about-version'));
    fireEvent.click(overlay);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.mouseDown(overlay);
    fireEvent.click(overlay);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps Tab inside the sheet while it is open', async () => {
    await renderDialog();
    const telegram = screen.getByRole('link', { name: '@stepanaske' });
    const copy = screen.getByRole('button', { name: 'Копіювати версію' });

    copy.focus();
    fireEvent.keyDown(copy, { key: 'Tab' });
    expect(document.activeElement).toBe(telegram);

    telegram.focus();
    fireEvent.keyDown(telegram, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(copy);
  });

  it('copies the version text for bug reports', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await renderDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Копіювати версію' }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith('Ovid Reader 1.2.3\nElectron 30.5.1 · Chromium 124.0.6367.243 · Windows x64')
    );
    expect(await screen.findByRole('button', { name: 'Скопійовано' })).toBeInTheDocument();
  });

  it('speaks English when the interface language is English', async () => {
    localStorage.setItem('ovid_locale', 'en');
    await renderDialog();
    expect(screen.getByRole('dialog', { name: /ABOUT/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show license text' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });
});
