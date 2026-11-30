import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { ZipWriter, crc32, listZip, readBlobBytes, readZipEntry, ZipError } from '../../src/backup/zip';

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

async function errorCode(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    return e instanceof ZipError ? e.code : String(e);
  }
  return undefined;
}

describe('zip', () => {
  it('computes the standard CRC-32', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });

  it('writes files that it reads back, byte for byte', async () => {
    const book = new Uint8Array(70000).map((_, i) => (i * 7) & 0xff);
    const zip = new ZipWriter(new Date(2026, 10, 29, 14, 30, 10));
    zip.add('library.json', '{"книжки":1}');
    zip.add('files/a.epub', book.buffer);
    zip.add('empty.txt', new Uint8Array(0));
    expect(zip.count).toBe(3);
    const blob = zip.finish();

    const entries = await listZip(blob);
    expect(entries.map((e) => e.name)).toEqual(['library.json', 'files/a.epub', 'empty.txt']);
    expect(text(await readZipEntry(blob, entries[0]))).toBe('{"книжки":1}');
    expect(Array.from(await readZipEntry(blob, entries[1]))).toEqual(Array.from(book));
    expect((await readZipEntry(blob, entries[2])).byteLength).toBe(0);
  });

  it('is an ordinary ZIP: another archiver reads it, and it reads a compressed one', async () => {
    const zip = new ZipWriter();
    zip.add('a.txt', 'Перша книжка');
    zip.add('b/c.txt', 'друга');
    const ours = await JSZip.loadAsync(await readBlobBytes(zip.finish()));
    expect(await ours.file('a.txt')!.async('string')).toBe('Перша книжка');
    expect(await ours.file('b/c.txt')!.async('string')).toBe('друга');

    const other = new JSZip();
    other.file('library.json', 'стиснений '.repeat(200));
    const packed = await other.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const blob = new Blob([packed]);
    const entries = await listZip(blob);
    expect(entries[0].method).toBe(8);
    expect(text(await readZipEntry(blob, entries[0]))).toBe('стиснений '.repeat(200));
  });

  it('tells a non-archive and a damaged file apart', async () => {
    expect(await errorCode(listZip(new Blob(['просто текст, а не архів'])))).toBe('not-zip');

    const zip = new ZipWriter();
    zip.add('files/a.epub', new Uint8Array(1000).fill(65));
    const bytes = new Uint8Array(await readBlobBytes(zip.finish()));
    bytes[30 + 'files/a.epub'.length + 500] ^= 0xff; // зіпсований байт посеред книжки
    const damaged = new Blob([bytes]);
    const [entry] = await listZip(damaged);
    expect(await errorCode(readZipEntry(damaged, entry))).toBe('corrupt');
  });
});
