import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

// public/safe-url.js is a plain CommonJS module: the Electron main process loads it with require().
const nodeRequire = createRequire(import.meta.url);
const { isSafeExternalUrl } = nodeRequire('../../public/safe-url.js') as { isSafeExternalUrl: (value: unknown) => boolean };

describe('isSafeExternalUrl: what the main process may open in the system browser', () => {
  it('allows ordinary https links, among them the two the About page uses', () => {
    expect(isSafeExternalUrl('https://t.me/stepanaske')).toBe(true);
    expect(isSafeExternalUrl('https://github.com/GabrielDrapor/ovid')).toBe(true);
    expect(isSafeExternalUrl('HTTPS://GitHub.com/x?y=1#z')).toBe(true);
  });

  it('refuses every other scheme', () => {
    const bad = [
      'http://t.me/stepanaske',
      'file:///C:/Windows/System32/calc.exe',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'ms-msdt:/id PCWDiagnostic',
      'tg://resolve?domain=stepanaske',
      'mailto:someone@example.com',
      'ftp://example.com/file',
      'vbscript:msgbox(1)',
    ];
    for (const url of bad) expect(isSafeExternalUrl(url), url).toBe(false);
  });

  it('refuses credentials in the address, a missing host and plain junk', () => {
    expect(isSafeExternalUrl('https://user:secret@example.com/')).toBe(false);
    expect(isSafeExternalUrl('https://user@example.com/')).toBe(false);
    expect(isSafeExternalUrl('https://')).toBe(false);
    expect(isSafeExternalUrl('https://:443/path')).toBe(false);
    expect(isSafeExternalUrl('t.me/stepanaske')).toBe(false);
    expect(isSafeExternalUrl('not a url')).toBe(false);
    expect(isSafeExternalUrl('')).toBe(false);
  });

  it('refuses non-strings and absurdly long values', () => {
    for (const value of [undefined, null, 42, {}, [], ['https://t.me/x'], true]) {
      expect(isSafeExternalUrl(value), String(value)).toBe(false);
    }
    expect(isSafeExternalUrl('https://example.com/' + 'a'.repeat(2100))).toBe(false);
    expect(isSafeExternalUrl('https://example.com/' + 'a'.repeat(100))).toBe(true);
  });
});
