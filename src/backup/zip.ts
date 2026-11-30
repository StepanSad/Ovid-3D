/**
 * Мінімальний ZIP для резервної копії бібліотеки.
 *
 * Пишемо без стиснення (STORE: EPUB і PDF уже стиснені) і частинами в Blob: кожну книжку одразу загортаємо в Blob,
 * тож масив її байтів можна відпустити, а великі Blob Chromium сам тримає на диску — книжки не лежать у пам'яті
 * всі разом. Читаємо зрізами того самого Blob — по одному файлу. Розуміємо й звичайний DEFLATE (копію могли
 * перепакувати іншим архіватором). Без ZIP64: до 65 535 файлів і 4 ГБ — для бібліотеки досить, більше — помилка.
 */

export type ZipErrorCode = 'not-zip' | 'corrupt' | 'unsupported' | 'too-big';

export class ZipError extends Error {
  constructor(readonly code: ZipErrorCode) {
    super(`zip: ${code}`);
    this.name = 'ZipError';
  }
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const END_SIG = 0x06054b50;
const UTF8_NAMES = 0x0800;
const LIMIT = 0xfffffffe;

function dosDateTime(d: Date): { time: number; date: number } {
  const year = Math.min(2107, Math.max(1980, d.getFullYear()));
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

const encoder = new TextEncoder();

function toBytes(data: Uint8Array | ArrayBuffer | string): Uint8Array {
  if (typeof data === 'string') return encoder.encode(data);
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}

/** Збирає ZIP по файлу: add(...) кожного, наприкінці finish() — готовий Blob */
export class ZipWriter {
  private parts: Blob[] = [];
  private central: Uint8Array[] = [];
  private offset = 0;
  private readonly stamp: { time: number; date: number };

  constructor(date: Date = new Date()) {
    this.stamp = dosDateTime(date);
  }

  /** Скільки файлів уже додано */
  get count(): number {
    return this.central.length;
  }

  add(name: string, data: Uint8Array | ArrayBuffer | string): void {
    const bytes = toBytes(data);
    const nameBytes = encoder.encode(name);
    const size = bytes.byteLength;
    const localSize = 30 + nameBytes.length;
    if (this.central.length >= 0xffff || this.offset + localSize + size > LIMIT) throw new ZipError('too-big');
    const crc = crc32(bytes);
    const { time, date } = this.stamp;

    const local = new Uint8Array(localSize);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, LOCAL_SIG, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, UTF8_NAMES, true);
    lv.setUint16(8, 0, true); // STORE
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);
    // Blob копіює байти у своє сховище: масив книжки після цього можна відпускати
    this.parts.push(new Blob([local, bytes]));

    const entry = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(entry.buffer);
    cv.setUint32(0, CENTRAL_SIG, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, UTF8_NAMES, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, this.offset, true);
    entry.set(nameBytes, 46);
    this.central.push(entry);

    this.offset += localSize + size;
  }

  /** type — тип Blob: файл зі своїм розширенням (резервна копія .ovd) не мусить зватися архівом */
  finish(type = 'application/zip'): Blob {
    const centralSize = this.central.reduce((n, e) => n + e.length, 0);
    if (this.offset + centralSize > LIMIT) throw new ZipError('too-big');
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, END_SIG, true);
    ev.setUint16(8, this.central.length, true);
    ev.setUint16(10, this.central.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, this.offset, true);
    return new Blob([...this.parts, ...this.central, end], { type });
  }
}

export interface ZipEntry {
  name: string;
  /** 0 — без стиснення, 8 — DEFLATE */
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  /** Де в архіві починається локальний заголовок файлу */
  offset: number;
}

/** Байти Blob (у jsdom немає Blob.arrayBuffer — тоді через FileReader) */
export function readBlobBytes(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

/** Зміст архіву — з центрального каталогу наприкінці файлу (самі файли не читаємо) */
export async function listZip(blob: Blob): Promise<ZipEntry[]> {
  const tailSize = Math.min(blob.size, 22 + 0xffff);
  if (tailSize < 22) throw new ZipError('not-zip');
  const tail = new DataView(await readBlobBytes(blob.slice(blob.size - tailSize)));
  let end = -1;
  for (let i = tailSize - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === END_SIG) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new ZipError('not-zip');
  const count = tail.getUint16(end + 10, true);
  const centralSize = tail.getUint32(end + 12, true);
  const centralOffset = tail.getUint32(end + 16, true);
  if (count === 0xffff || centralOffset === 0xffffffff || centralSize === 0xffffffff) throw new ZipError('unsupported');
  if (centralOffset + centralSize > blob.size) throw new ZipError('corrupt');

  const central = new DataView(await readBlobBytes(blob.slice(centralOffset, centralOffset + centralSize)));
  const decoder = new TextDecoder();
  const entries: ZipEntry[] = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > central.byteLength || central.getUint32(p, true) !== CENTRAL_SIG) throw new ZipError('corrupt');
    const nameLength = central.getUint16(p + 28, true);
    const extraLength = central.getUint16(p + 30, true);
    const commentLength = central.getUint16(p + 32, true);
    if (p + 46 + nameLength > central.byteLength) throw new ZipError('corrupt');
    entries.push({
      name: decoder.decode(new Uint8Array(central.buffer, central.byteOffset + p + 46, nameLength)),
      method: central.getUint16(p + 10, true),
      crc: central.getUint32(p + 16, true),
      compressedSize: central.getUint32(p + 20, true),
      size: central.getUint32(p + 24, true),
      offset: central.getUint32(p + 42, true),
    });
    p += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

type Decompressor = new (format: string) => TransformStream<Uint8Array, Uint8Array>;

async function inflateRaw(data: ArrayBuffer): Promise<ArrayBuffer> {
  // DecompressionStream є в Chromium і Node, але не в типах цієї версії TypeScript
  const Decompression = (globalThis as unknown as { DecompressionStream?: Decompressor }).DecompressionStream;
  if (!Decompression) throw new ZipError('unsupported');
  const stream = new Response(data).body!.pipeThrough(new Decompression('deflate-raw'));
  return new Response(stream).arrayBuffer();
}

/** Байти одного файлу з архіву; перевіряє розмір і контрольну суму */
export async function readZipEntry(blob: Blob, entry: ZipEntry): Promise<Uint8Array> {
  const head = new DataView(await readBlobBytes(blob.slice(entry.offset, entry.offset + 30)));
  if (head.byteLength < 30 || head.getUint32(0, true) !== LOCAL_SIG) throw new ZipError('corrupt');
  const start = entry.offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
  const raw = await readBlobBytes(blob.slice(start, start + entry.compressedSize));
  if (raw.byteLength !== entry.compressedSize) throw new ZipError('corrupt');
  let bytes: Uint8Array;
  if (entry.method === 0) bytes = new Uint8Array(raw);
  else if (entry.method === 8) {
    try {
      bytes = new Uint8Array(await inflateRaw(raw));
    } catch (e) {
      throw e instanceof ZipError ? e : new ZipError('corrupt');
    }
  } else throw new ZipError('unsupported');
  if (bytes.byteLength !== entry.size || crc32(bytes) !== entry.crc) throw new ZipError('corrupt');
  return bytes;
}
