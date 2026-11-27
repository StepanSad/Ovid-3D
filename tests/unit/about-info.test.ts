import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  ABOUT,
  formatRuntimeLine,
  formatVersionReport,
  licenseParagraphs,
  loadAppInfo,
  openExternalLink,
  platformLabel,
} from '../../src/about/aboutInfo';
import { LICENSE_TEXT } from '../../src/about/licenseText';

const win = window as unknown as { electronAPI?: unknown };

afterEach(() => {
  delete win.electronAPI;
  delete process.env.REACT_APP_VERSION;
  vi.restoreAllMocks();
});

describe('About page data', () => {
  it('points at the developer’s Telegram and the original OVID repository over https', () => {
    expect(ABOUT.developer).toBe('Stepanaske');
    expect(ABOUT.telegramUrl).toBe('https://t.me/stepanaske');
    expect(ABOUT.telegramUrl).toBe(`https://t.me/${ABOUT.telegramHandle.replace('@', '')}`);
    expect(ABOUT.originalUrl).toBe('https://github.com/GabrielDrapor/ovid');
    expect(ABOUT.originalUrl.endsWith(ABOUT.originalRepo)).toBe(true);
    for (const url of [ABOUT.telegramUrl, ABOUT.originalUrl]) expect(url.startsWith('https://')).toBe(true);
  });

  it('shows the original license word for word: the same text as the LICENSE file', () => {
    const normalize = (text: string) => text.replace(/\r\n/g, '\n').trim();
    const file = fs.readFileSync(path.resolve(__dirname, '../../LICENSE'), 'utf8');
    expect(normalize(LICENSE_TEXT)).toBe(normalize(file));
    expect(LICENSE_TEXT.startsWith('MIT License')).toBe(true);
    expect(LICENSE_TEXT).toContain(ABOUT.licenseCopyright);
  });
});

describe('licenseParagraphs', () => {
  it('glues the 80-column lines of each paragraph and loses no word of the license', () => {
    const paragraphs = licenseParagraphs(LICENSE_TEXT);
    expect(paragraphs[0]).toBe('MIT License');
    expect(paragraphs[1]).toBe('Copyright (c) 2025 Ovid Contributors');
    expect(paragraphs).toHaveLength(5);
    expect(paragraphs.every((p) => !p.includes('\n'))).toBe(true);
    expect(paragraphs.join(' ')).toBe(LICENSE_TEXT.replace(/\s+/g, ' ').trim());
  });

  it('copes with CRLF input and stray blank lines', () => {
    expect(licenseParagraphs('A one\r\ntwo\r\n\r\n\r\n\r\nB three\r\n')).toEqual(['A one two', 'B three']);
    expect(licenseParagraphs('')).toEqual([]);
  });
});

describe('version text', () => {
  const full = { version: '1.2.3', electron: '30.5.1', chrome: '124.0.6367.243', platform: 'win32', arch: 'x64' };

  it('names the operating system for humans', () => {
    expect(platformLabel('win32')).toBe('Windows');
    expect(platformLabel('darwin')).toBe('macOS');
    expect(platformLabel('linux')).toBe('Linux');
    expect(platformLabel('freebsd')).toBe('freebsd');
    expect(platformLabel(undefined)).toBe('');
  });

  it('builds the runtime line and leaves it empty when the environment is unknown (browser)', () => {
    expect(formatRuntimeLine(full)).toBe('Electron 30.5.1 · Chromium 124.0.6367.243 · Windows x64');
    expect(formatRuntimeLine({ version: 'dev' })).toBe('');
    expect(formatRuntimeLine({ version: '1', platform: 'linux' })).toBe('Linux');
  });

  it('builds the text of the “copy version” button', () => {
    expect(formatVersionReport(full)).toBe('Ovid Reader 1.2.3\nElectron 30.5.1 · Chromium 124.0.6367.243 · Windows x64');
    expect(formatVersionReport({ version: 'dev' })).toBe('Ovid Reader dev');
  });
});

describe('loadAppInfo', () => {
  it('takes the version from the Electron main process when it answers', async () => {
    const info = { version: '1.2.3', electron: '30.5.1' };
    win.electronAPI = { getAppInfo: vi.fn().mockResolvedValue(info) };
    await expect(loadAppInfo()).resolves.toEqual(info);
  });

  it('falls back to the build-time version, then to “dev”, when there is no Electron or it fails', async () => {
    await expect(loadAppInfo()).resolves.toEqual({ version: 'dev' });

    process.env.REACT_APP_VERSION = '9.9.9';
    await expect(loadAppInfo()).resolves.toEqual({ version: '9.9.9' });

    win.electronAPI = { getAppInfo: vi.fn().mockRejectedValue(new Error('no handler')) };
    await expect(loadAppInfo()).resolves.toEqual({ version: '9.9.9' });

    win.electronAPI = { getAppInfo: vi.fn().mockResolvedValue({ version: '' }) };
    await expect(loadAppInfo()).resolves.toEqual({ version: '9.9.9' });

    win.electronAPI = { minimize: () => {} }; // an older preload without getAppInfo
    await expect(loadAppInfo()).resolves.toEqual({ version: '9.9.9' });
  });
});

describe('openExternalLink', () => {
  it('asks the Electron main process to open the link and does not open a window itself', async () => {
    const openExternal = vi.fn().mockResolvedValue(true);
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    win.electronAPI = { openExternal };
    await openExternalLink('https://t.me/stepanaske');
    expect(openExternal).toHaveBeenCalledWith('https://t.me/stepanaske');
    expect(open).not.toHaveBeenCalled();
  });

  it('opens a detached browser tab when there is no Electron (dev server in a browser)', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    await openExternalLink('https://github.com/GabrielDrapor/ovid');
    expect(open).toHaveBeenCalledWith('https://github.com/GabrielDrapor/ovid', '_blank', 'noopener,noreferrer');
  });
});
