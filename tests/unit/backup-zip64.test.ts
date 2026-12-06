import JSZip from 'jszip';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ZipWriter, listZip, readBlobBytes, readZipEntry, ZipError } from '../../src/backup/zip';

// ZIP64: архіви понад 4 ГБ або з понад 65 535 файлів. Справжні гігабайти в тесті не покласти, тому «поріг ZIP64»
// знижуємо (zip64At): ті самі записи виходять на кількох байтах. Чи читає такий архів сторонній архіватор, перевіряє
// JSZip тут і Python zipfile в прогоні на справжніх чотирьох гігабайтах.

const END64_SIG = 0x06064b50;
const LOCATOR64_SIG = 0x07064b50;
const CENTRAL_SIG = 0x02014b50;
const MAX32 = 0xffffffff;
const TWO32 = 0x100000000;

const bytesOf = async (blob: Blob) => new Uint8Array(await readBlobBytes(blob));
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const u64 = (v: DataView, pos: number) => v.getUint32(pos + 4, true) * TWO32 + v.getUint32(pos, true);
const setU64 = (v: DataView, pos: number, value: number) => {
  v.setUint32(pos, value % TWO32, true);
  v.setUint32(pos + 4, Math.floor(value / TWO32), true);
};
const pattern = (size: number, seed = 7) => new Uint8Array(size).map((_, i) => (i * seed + 3) & 0xff);

function hasSignature(bytes: Uint8Array, sig: number): boolean {
  const v = viewOf(bytes);
  for (let i = 0; i + 4 <= bytes.length; i++) if (v.getUint32(i, true) === sig) return true;
  return false;
}

async function errorCode(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    return e instanceof ZipError ? e.code : String(e);
  }
  return undefined;
}

const STAMP = new Date(2026, 10, 29, 14, 30, 10);

/** Три файли: звичайний, великий (розмір не вміщується) і той, що лежить далі за межею (зсув не вміщується) */
async function smallZip64() {
  const big = pattern(150);
  const zip = new ZipWriter(STAMP, { zip64At: 100 });
  zip.add('small.txt', 'hello');
  zip.add('big.bin', big);
  zip.add('after.txt', 'after the big one');
  return { zip, big, blob: zip.finish() };
}

describe('zip: ZIP64', () => {
  it('leaves a small archive byte for byte as it was, so older versions of Ovid still read small backups and parcels', async () => {
    const zip = new ZipWriter(STAMP);
    zip.add('library.json', '{"книжки":1}');
    zip.add('files/a.epub', new Uint8Array(70000).map((_, i) => (i * 7) & 0xff));
    zip.add('empty.txt', new Uint8Array(0));
    const bytes = await bytesOf(zip.finish());
    expect(bytes.length).toBe(70334);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe('1f1008885858ccd06680490c9806a848b520d1667dbe48635729b946ec0fb59a');
    expect(hasSignature(bytes, END64_SIG)).toBe(false);
  });

  it('puts only what does not fit into ZIP64, and reads every file back', async () => {
    const { zip, big, blob } = await smallZip64();
    const bytes = await bytesOf(blob);
    expect(hasSignature(bytes, END64_SIG)).toBe(true);
    expect(hasSignature(bytes, LOCATOR64_SIG)).toBe(true);

    const entries = await listZip(blob);
    // small.txt: 39 байтів заголовка і 5 даних; big.bin: 30+7+20 заголовка і 150 даних; after.txt — далі за 100
    expect(entries.map((e) => [e.name, e.size, e.compressedSize, e.offset])).toEqual([
      ['small.txt', 5, 5, 0],
      ['big.bin', 150, 150, 44],
      ['after.txt', 17, 17, 251],
    ]);
    expect(zip.size).toBe(251 + 30 + 'after.txt'.length + 17);
    expect(text(await readZipEntry(blob, entries[0]))).toBe('hello');
    expect(Array.from(await readZipEntry(blob, entries[1]))).toEqual(Array.from(big));
    expect(text(await readZipEntry(blob, entries[2]))).toBe('after the big one');

    // у центральному каталозі: small.txt без додаткових полів, big.bin — обидва розміри (16), after.txt — лише зсув (8)
    const v = viewOf(bytes);
    let p = zip.size;
    const extras: number[] = [];
    for (let i = 0; i < 3; i++) {
      expect(v.getUint32(p, true)).toBe(CENTRAL_SIG);
      extras.push(v.getUint16(p + 30, true));
      p += 46 + v.getUint16(p + 28, true) + v.getUint16(p + 30, true);
    }
    expect(extras).toEqual([0, 20, 12]);
  });

  it('is a valid ZIP64 archive for another archiver too', async () => {
    const { big, blob } = await smallZip64();
    const other = await JSZip.loadAsync(await bytesOf(blob));
    expect(Object.keys(other.files)).toEqual(['small.txt', 'big.bin', 'after.txt']);
    expect(await other.file('small.txt')!.async('string')).toBe('hello');
    expect(Array.from(await other.file('big.bin')!.async('uint8array'))).toEqual(Array.from(big));
    expect(await other.file('after.txt')!.async('string')).toBe('after the big one');
  });

  it('can make every file ZIP64, even the first one at offset 0 and an empty one', async () => {
    const zip = new ZipWriter(STAMP, { zip64At: 0 });
    zip.add('a.txt', 'перший');
    zip.add('empty.txt', new Uint8Array(0));
    zip.add('b.bin', pattern(300));
    const blob = zip.finish();
    const entries = await listZip(blob);
    expect(entries.map((e) => [e.name, e.size, e.offset])).toEqual([
      ['a.txt', 12, 0],
      ['empty.txt', 0, 30 + 5 + 20 + 12],
      ['b.bin', 300, 30 + 5 + 20 + 12 + 30 + 9 + 20],
    ]);
    expect(text(await readZipEntry(blob, entries[0]))).toBe('перший');
    expect((await readZipEntry(blob, entries[1])).byteLength).toBe(0);
    expect(Array.from(await readZipEntry(blob, entries[2]))).toEqual(Array.from(pattern(300)));
    const other = await JSZip.loadAsync(await bytesOf(blob));
    expect(await other.file('a.txt')!.async('string')).toBe('перший');
  });

  it('writes sizes and offsets beyond 4 GB as real 64-bit numbers', async () => {
    // справжні гігабайти не покласти — підсовуємо писарю, що він уже «записав» п'ять мільярдів байтів
    const zip = new ZipWriter(STAMP);
    (zip as unknown as { offset: number }).offset = 5_000_000_000;
    zip.add('x.txt', 'x');
    expect(zip.size).toBe(5_000_000_000 + 30 + 5 + 1);
    const bytes = await bytesOf(zip.finish());
    const v = viewOf(bytes);
    const end = bytes.length - 22;
    const locator = end - 20;
    const record = locator - 56;
    // звичайний кінцевий запис: зсув каталогу — «усі одиниці»
    expect(v.getUint32(end + 16, true)).toBe(MAX32);
    expect(v.getUint16(end + 10, true)).toBe(1);
    // вказівник і запис ZIP64
    const centralStart = 5_000_000_036;
    expect(v.getUint32(locator, true)).toBe(LOCATOR64_SIG);
    expect(u64(v, locator + 8)).toBe(centralStart + 63);
    expect(v.getUint32(record, true)).toBe(END64_SIG);
    expect(u64(v, record + 40)).toBe(63); // розмір каталогу
    expect(u64(v, record + 48)).toBe(centralStart); // де він починається
    // запис файлу в каталозі: зсув у додатковому полі
    const entry = 30 + 5 + 1; // у цьому Blob каталог іде одразу за єдиним файлом
    expect(v.getUint32(entry, true)).toBe(CENTRAL_SIG);
    expect(v.getUint32(entry + 42, true)).toBe(MAX32);
    expect(v.getUint16(entry + 30, true)).toBe(12);
    expect(u64(v, entry + 46 + 5 + 4)).toBe(5_000_000_000);
  });

  it('reads sizes and offsets beyond 4 GB as real 64-bit numbers', async () => {
    const { zip, blob } = await smallZip64();
    const bytes = await bytesOf(blob);
    const v = viewOf(bytes);
    // big.bin — другий запис каталогу: розмір і стиснений розмір у додатковому полі
    const second = zip.size + 46 + 'small.txt'.length;
    expect(v.getUint16(second + 30, true)).toBe(20);
    setU64(v, second + 46 + 'big.bin'.length + 4, 3_000_000_000);
    setU64(v, second + 46 + 'big.bin'.length + 12, 3_000_000_001);
    // after.txt — третій: зсув
    const third = second + 46 + 'big.bin'.length + 20;
    setU64(v, third + 46 + 'after.txt'.length + 4, 7_000_000_000);
    const entries = await listZip(new Blob([bytes]));
    expect(entries[1]).toMatchObject({ name: 'big.bin', size: 3_000_000_000, compressedSize: 3_000_000_001 });
    expect(entries[2]).toMatchObject({ name: 'after.txt', offset: 7_000_000_000 });
  });

  it('switches to ZIP64 at 65 535 files and not before', async () => {
    const fill = (n: number) => {
      const zip = new ZipWriter(STAMP);
      for (let i = 0; i < n; i++) zip.add(i.toString(36), '');
      return zip.finish();
    };
    const plain = fill(65534);
    const plainBytes = await bytesOf(plain);
    expect(hasSignature(plainBytes, END64_SIG)).toBe(false);
    const plainEntries = await listZip(plain);
    expect(plainEntries.length).toBe(65534);
    expect(plainEntries[65533].name).toBe((65533).toString(36));

    const wide = fill(65535);
    const wideBytes = await bytesOf(wide);
    expect(hasSignature(wideBytes, END64_SIG)).toBe(true);
    expect(viewOf(wideBytes).getUint16(wideBytes.length - 22 + 10, true)).toBe(0xffff);
    const wideEntries = await listZip(wide);
    expect(wideEntries.length).toBe(65535);
    expect(wideEntries[65534].name).toBe((65534).toString(36));
    expect(wideEntries[12345].offset).toBeGreaterThan(wideEntries[12344].offset);
  });

  it('reads an archive written by another program (Python zipfile, forced into ZIP64)', async () => {
    const fixture = Uint8Array.from(atob('UEsDBBQAAAAAAC05hl2sugr4CwAAAAsAAAAFAAAAYS50eHRoZWxsbyB6aXA2NFBLAwQtAAAAAAAtOYZdgGEI7f//////////CQAUAGRpci9iLmJpbgEAEADIAAAAAAAAAMgAAAAAAAAAAAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8gISIjJCUmJygpKissLS4vMDEyMzQ1Njc4OTo7PD0+P0BBQkNERUZHSElKS0xNTk9QUVJTVFVWV1hZWltcXV5fYGFiY2RlZmdoaWprbG1ub3BxcnN0dXZ3eHl6e3x9fn+AgYKDhIWGh4iJiouMjY6PkJGSk5SVlpeYmZqbnJ2en6ChoqOkpaanqKmqq6ytrq+wsbKztLW2t7i5uru8vb6/wMHCw8TFxsdQSwMEFAAACAAALTmGXbV47+YTAAAAEwAAAA0AAADDvG7Dr2NvZGUudHh00J/RgNC40LLRltGCLCBaSVA2NFBLAwQtAAAACAAtOYZdkUt+gf//////////CgAUAHBhY2tlZC50eHQBABAAvAIAAAAAAAARAAAAAAAAACtKLUhNLFEoGqVGKYUhRgEAUEsBAhQAFAAAAAAALTmGXay6CvgLAAAACwAAAAUAAAAAAAAAAAAAAIABAAAAAGEudHh0UEsBAi0ALQAAAAAALTmGXYBhCO3//////////wkAFAAAAAAAAAAAAIABLgAAAGRpci9iLmJpbgEAEADIAAAAAAAAAMgAAAAAAAAAUEsBAi0ALQAACAAALTmGXbV47+YTAAAAEwAAAA0ADAAAAAAAAAAAAIAB/////8O8bsOvY29kZS50eHQBAAgAMQEAAAAAAABQSwECLQAtAAAACAAtOYZdkUt+gf//////////CgAcAAAAAAAAAAAAgAH/////cGFja2VkLnR4dAEAGAC8AgAAAAAAABEAAAAAAAAAbwEAAAAAAABQSwYGLAAAAAAAAAAtAC0AAAAAAAAAAAAEAAAAAAAAAAQAAAAAAAAAGQEAAAAAAAC8AQAAAAAAAFBLBgcAAAAA1QIAAAAAAAABAAAAUEsFBgAAAAAEAAQAGQEAALwBAAAAAA=='), (c) => c.charCodeAt(0));
    expect(fixture.length).toBe(823);
    const blob = new Blob([fixture]);
    const entries = await listZip(blob);
    expect(entries.map((e) => [e.name, e.size, e.compressedSize, e.offset, e.method])).toEqual([
      ['a.txt', 11, 11, 0, 0],
      ['dir/b.bin', 200, 200, 46, 0],
      ['ünïcode.txt', 19, 19, 305, 0],
      ['packed.txt', 700, 17, 367, 8],
    ]);
    expect(text(await readZipEntry(blob, entries[0]))).toBe('hello zip64');
    expect(Array.from(await readZipEntry(blob, entries[1]))).toEqual(Array.from({ length: 200 }, (_, i) => i));
    expect(text(await readZipEntry(blob, entries[2]))).toBe('Привіт, ZIP64');
    expect(text(await readZipEntry(blob, entries[3]))).toBe('repeat '.repeat(100));
  });

  describe('a damaged ZIP64 archive is refused, not misread', () => {
    interface At {
      end: number;
      locator: number;
      record: number;
      /** Початок центрального каталогу; перший запис (small.txt) — 55 байтів, другий (big.bin) іде за ним */
      central: number;
    }
    const SECOND = 46 + 'small.txt'.length;
    const SECOND_EXTRA_SIZE = SECOND + 46 + 'big.bin'.length + 2;

    async function damaged(change: (v: DataView, at: At) => void) {
      const { zip, blob } = await smallZip64();
      const bytes = await bytesOf(blob);
      const end = bytes.length - 22;
      const locator = end - 20;
      change(viewOf(bytes), { end, locator, record: locator - 56, central: zip.size });
      return errorCode(listZip(new Blob([bytes])));
    }

    it('is fine untouched (the same archive, so the cases below really break it)', async () => {
      expect(await damaged(() => {})).toBeUndefined();
    });

    it('when the pointer to the ZIP64 record is gone', async () => {
      expect(await damaged((v, at) => v.setUint32(at.locator, 0, true))).toBe('corrupt');
    });

    it('when the pointer leads outside the file', async () => {
      expect(await damaged((v, at) => setU64(v, at.locator + 8, 9_000_000_000))).toBe('corrupt');
    });

    it('when the ZIP64 record is not where the pointer says', async () => {
      expect(await damaged((v, at) => v.setUint32(at.record, 0, true))).toBe('corrupt');
    });

    it('when the central directory would lie beyond the end of the file', async () => {
      expect(await damaged((v, at) => setU64(v, at.record + 48, 9_000_000_000))).toBe('corrupt');
    });

    it('when a number is too big to be a size or an offset in a file', async () => {
      expect(await damaged((v, at) => v.setUint32(at.record + 48 + 4, 0x7fffffff, true))).toBe('corrupt');
    });

    it('when the directory claims more files than it can hold', async () => {
      expect(
        await damaged((v, at) => {
          v.setUint16(at.end + 10, 0xffff, true);
          setU64(v, at.record + 32, 1_000_000_000);
        })
      ).toBe('corrupt');
    });

    it('when a file size is too big for a number we can hold exactly', async () => {
      // перевіряється вже при читанні каталогу: нічого іншого цей розмір до читання файлу не зачіпає
      expect(await damaged((v, at) => v.setUint32(at.central + SECOND + 46 + 'big.bin'.length + 4 + 4, 0x7fffffff, true))).toBe('corrupt');
    });

    it('when an entry says its size is in ZIP64 but has no such field', async () => {
      expect(await damaged((v, at) => v.setUint16(at.central + SECOND + 30, 0, true))).toBe('corrupt');
    });

    it('when the field is shorter than the numbers it should hold', async () => {
      expect(
        await damaged((v, at) => {
          v.setUint16(at.central + SECOND + 30, 12, true); // поле з 4 байтів заголовка й лише 8 даних
          v.setUint16(at.central + SECOND_EXTRA_SIZE, 8, true);
        })
      ).toBe('corrupt');
    });

    it('when the field claims to be longer than the entry itself', async () => {
      expect(await damaged((v, at) => v.setUint16(at.central + SECOND_EXTRA_SIZE, 0x1000, true))).toBe('corrupt');
    });
  });
});
