import { describe, expect, it } from 'vitest';
import { formatSize } from '../../src/i18n/size';

const KIB = 1024;
const MIB = KIB * 1024;
const GIB = MIB * 1024;

describe('file size for people', () => {
  it('counts in 1024, as Windows does, and uses the language of the app', () => {
    expect(formatSize(0, 'uk')).toBe('0 КБ');
    expect(formatSize(1536, 'uk')).toBe('2 КБ');
    expect(formatSize(5 * MIB, 'uk')).toBe('5 МБ');
    expect(formatSize(410 * MIB, 'uk')).toBe('410 МБ');
    expect(formatSize(GIB, 'uk')).toBe('1,0 ГБ');
    expect(formatSize(4.8 * GIB, 'uk')).toBe('4,8 ГБ');
    expect(formatSize(4.8 * GIB, 'en')).toBe('4.8 GB');
    expect(formatSize(5 * MIB, 'en')).toBe('5 MB');
    expect(formatSize(1536, 'en')).toBe('2 KB');
  });

  it('shows a sensible number when the size is nonsense', () => {
    expect(formatSize(-5, 'uk')).toBe('0 КБ');
    expect(formatSize(Number.NaN, 'en')).toBe('0 KB');
    expect(formatSize(Number.POSITIVE_INFINITY, 'en')).toBe('0 KB');
  });
});
