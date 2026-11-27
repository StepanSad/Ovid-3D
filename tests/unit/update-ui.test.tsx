import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AboutDialog } from '../../src/components/AboutDialog';
import { I18nProvider } from '../../src/i18n';
import { ABOUT, releaseNotesUrl } from '../../src/about/aboutInfo';
import { hasUpdateToInstall, UpdateState, UpdateStatus } from '../../src/updates/updateState';
import { useUpdateState } from '../../src/updates/useUpdateState';

const win = window as unknown as { electronAPI?: unknown };
const about = ABOUT as unknown as { repoUrl: string };

const st = (status: UpdateStatus, extra: Partial<UpdateState> = {}): UpdateState => ({
  status,
  version: null,
  progress: null,
  error: null,
  checkedAt: null,
  ...extra,
});

/** Підставляє electronAPI, яким керує тест; emit() імітує подію оновлення з головного процесу. */
function installApi(initial: UpdateState | null) {
  let listener: ((state: UpdateState) => void) | null = null;
  const unsubscribe = vi.fn(() => {
    listener = null;
  });
  const api = {
    getAppInfo: vi.fn().mockResolvedValue({ version: '1.0.0' }),
    openExternal: vi.fn().mockResolvedValue(true),
    getUpdateState: vi.fn().mockResolvedValue(initial),
    onUpdateState: vi.fn((callback: (state: UpdateState) => void) => {
      listener = callback;
      return unsubscribe;
    }),
    checkForUpdates: vi.fn().mockResolvedValue(st('checking')),
    downloadUpdate: vi.fn().mockResolvedValue(st('downloading', { version: '1.2.0', progress: 0 })),
    installUpdate: vi.fn().mockResolvedValue(true),
  };
  win.electronAPI = api;
  return { api, unsubscribe, emit: (state: UpdateState) => act(() => listener?.(state)) };
}

async function renderAbout(status: UpdateStatus) {
  const utils = render(
    <I18nProvider>
      <AboutDialog open onClose={() => {}} />
    </I18nProvider>
  );
  await waitFor(() => expect(screen.getByTestId('about-updates')).toHaveAttribute('data-status', status));
  await waitFor(() => expect(screen.getByTestId('about-version')).not.toHaveTextContent('…'));
  return { ...utils, row: () => within(screen.getByTestId('about-updates')) };
}

beforeEach(() => {
  localStorage.setItem('ovid_locale', 'uk');
});

afterEach(() => {
  cleanup();
  delete win.electronAPI;
  about.repoUrl = '';
  vi.restoreAllMocks();
});

describe('update helpers', () => {
  it('flags only a found or downloaded update for the badge on the “?” button', () => {
    const flagged: UpdateStatus[] = ['available', 'downloaded'];
    const all: UpdateStatus[] = ['disabled', 'idle', 'checking', 'available', 'not-available', 'downloading', 'downloaded', 'error'];
    for (const status of all) expect(hasUpdateToInstall(st(status)), status).toBe(flagged.includes(status));
  });

  it('builds the release-notes link only when the repository address is known', () => {
    expect(releaseNotesUrl('1.2.0')).toBeNull(); // no repository yet
    about.repoUrl = 'https://github.com/owner/ovid-reader/';
    expect(releaseNotesUrl('1.2.0')).toBe('https://github.com/owner/ovid-reader/releases/tag/v1.2.0');
    expect(releaseNotesUrl('')).toBeNull();
  });
});

describe('useUpdateState', () => {
  function Probe() {
    const { state, check, download, install } = useUpdateState();
    return (
      <div>
        <span data-testid="status">{state.status}</span>
        <span data-testid="version">{state.version ?? '-'}</span>
        <button onClick={check}>check</button>
        <button onClick={download}>download</button>
        <button onClick={install}>install</button>
      </div>
    );
  }

  it('is “disabled” outside Electron', () => {
    render(<Probe />);
    expect(screen.getByTestId('status')).toHaveTextContent('disabled');
  });

  it('reads the current state, follows the events and unsubscribes on unmount', async () => {
    const { api, emit, unsubscribe } = installApi(st('idle'));
    const view = render(<Probe />);
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('idle'));
    expect(api.getUpdateState).toHaveBeenCalledTimes(1);

    emit(st('available', { version: '1.2.0' }));
    expect(screen.getByTestId('status')).toHaveTextContent('available');
    expect(screen.getByTestId('version')).toHaveTextContent('1.2.0');

    view.unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('takes the fresh state that an action returns, even if the event never arrives', async () => {
    const { api } = installApi(st('idle'));
    render(<Probe />);
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('idle'));

    api.checkForUpdates.mockResolvedValue(st('available', { version: '1.2.0' }));
    fireEvent.click(screen.getByText('check'));
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('available'));

    fireEvent.click(screen.getByText('download'));
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('downloading'));

    fireEvent.click(screen.getByText('install'));
    expect(api.installUpdate).toHaveBeenCalledTimes(1);
  });

  it('survives a main process that does not answer', async () => {
    const { api } = installApi(st('idle'));
    api.checkForUpdates.mockRejectedValue(new Error('no handler'));
    render(<Probe />);
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('idle'));
    fireEvent.click(screen.getByText('check'));
    await Promise.resolve();
    expect(screen.getByTestId('status')).toHaveTextContent('idle');
  });
});

describe('About page: the “Updates” row', () => {
  it('outside the installed app it only says so', async () => {
    delete win.electronAPI;
    const { row } = await renderAbout('disabled');
    expect(row().getByText('Оновлення перевіряються лише у встановленій програмі.')).toBeInTheDocument();
    expect(row().queryByRole('button')).not.toBeInTheDocument();
  });

  it('idle: offers to check, and the click goes to the main process', async () => {
    const { api } = installApi(st('idle'));
    const { row } = await renderAbout('idle');
    expect(row().getByText('Ще не перевіряли.')).toBeInTheDocument();
    fireEvent.click(row().getByRole('button', { name: 'Перевірити оновлення' }));
    expect(api.checkForUpdates).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByTestId('about-updates')).toHaveAttribute('data-status', 'checking'));
    expect(row().getByText('Перевіряємо оновлення…')).toBeInTheDocument();
    expect(row().queryByRole('button')).not.toBeInTheDocument(); // nothing to press while checking
  });

  it('up to date: says so and lets the user check again', async () => {
    installApi(st('not-available'));
    const { row } = await renderAbout('not-available');
    expect(row().getByText('Встановлено найновішу версію.')).toBeInTheDocument();
    expect(row().getByRole('button', { name: 'Перевірити ще раз' })).toBeInTheDocument();
  });

  it('available: names the version and downloads on request', async () => {
    const { api } = installApi(st('available', { version: '1.2.0' }));
    const { row } = await renderAbout('available');
    expect(row().getByText('Доступна версія 1.2.0.')).toBeInTheDocument();
    fireEvent.click(row().getByRole('button', { name: 'Завантажити' }));
    expect(api.downloadUpdate).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByTestId('about-updates')).toHaveAttribute('data-status', 'downloading'));
  });

  it('downloading: shows the percentage and a progress bar, no buttons', async () => {
    const { emit } = installApi(st('downloading', { version: '1.2.0', progress: 42 }));
    const { row } = await renderAbout('downloading');
    expect(row().getByText('Завантаження… 42%')).toBeInTheDocument();
    expect(row().getByRole('progressbar')).toHaveAttribute('aria-valuenow', '42');
    expect(row().queryByRole('button')).not.toBeInTheDocument();
    emit(st('downloading', { version: '1.2.0', progress: 77 }));
    expect(row().getByRole('progressbar')).toHaveAttribute('aria-valuenow', '77');
  });

  it('downloaded: offers to restart and install', async () => {
    const { api } = installApi(st('downloaded', { version: '1.2.0', progress: 100 }));
    const { row } = await renderAbout('downloaded');
    expect(row().getByText('Версію 1.2.0 завантажено, її можна встановити.')).toBeInTheDocument();
    fireEvent.click(row().getByRole('button', { name: 'Перезапустити й оновити' }));
    expect(api.installUpdate).toHaveBeenCalledTimes(1);
  });

  it('error: shows a plain message with the technical detail and a retry button', async () => {
    const { api } = installApi(st('error', { error: 'net::ERR_INTERNET_DISCONNECTED' }));
    const { row } = await renderAbout('error');
    expect(row().getByText('Не вдалося перевірити оновлення.')).toBeInTheDocument();
    expect(row().getByText('net::ERR_INTERNET_DISCONNECTED')).toBeInTheDocument();
    fireEvent.click(row().getByRole('button', { name: 'Спробувати ще' }));
    expect(api.checkForUpdates).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByTestId('about-updates')).toHaveAttribute('data-status', 'checking'));
  });

  it('follows the automatic check live: the row changes when the main process reports a new version', async () => {
    const { emit } = installApi(st('idle'));
    await renderAbout('idle');
    emit(st('available', { version: '1.3.0' }));
    await waitFor(() => expect(screen.getByTestId('about-updates')).toHaveAttribute('data-status', 'available'));
    expect(within(screen.getByTestId('about-updates')).getByText('Доступна версія 1.3.0.')).toBeInTheDocument();
  });

  it('links to the release notes and the source code only when the repository address is set', async () => {
    installApi(st('available', { version: '1.2.0' }));
    const first = await renderAbout('available');
    expect(first.row().queryByRole('link', { name: 'Що нового' })).not.toBeInTheDocument();
    expect(screen.queryByText('ВИХІДНИЙ КОД')).not.toBeInTheDocument();
    cleanup();

    about.repoUrl = 'https://github.com/owner/ovid-reader';
    installApi(st('available', { version: '1.2.0' }));
    const second = await renderAbout('available');
    expect(second.row().getByRole('link', { name: 'Що нового' })).toHaveAttribute(
      'href',
      'https://github.com/owner/ovid-reader/releases/tag/v1.2.0'
    );
    expect(screen.getByText('ВИХІДНИЙ КОД')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'github.com/owner/ovid-reader' })).toHaveAttribute(
      'href',
      'https://github.com/owner/ovid-reader'
    );
  });

  it('speaks English when the interface language is English', async () => {
    localStorage.setItem('ovid_locale', 'en');
    installApi(st('available', { version: '1.2.0' }));
    const { row } = await renderAbout('available');
    expect(row().getByText('UPDATES')).toBeInTheDocument();
    expect(row().getByText('Version 1.2.0 is available.')).toBeInTheDocument();
    expect(row().getByRole('button', { name: 'Download' })).toBeInTheDocument();
  });
});
