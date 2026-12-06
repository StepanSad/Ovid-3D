/**
 * Мінімальний ZIP для резервної копії бібліотеки.
 *
 * Пишемо без стиснення (STORE: EPUB і PDF уже стиснені) і частинами в Blob: кожну книжку одразу загортаємо в Blob,
 * тож масив її байтів можна відпустити, а великі Blob Chromium сам тримає на диску — книжки не лежать у пам'яті
 * всі разом. Читаємо зрізами того самого Blob — по одному файлу. Розуміємо й звичайний DEFLATE (копію могли
 * перепакувати іншим архіватором).
 *
 * ZIP64: архів понад 4 ГБ або з понад 65 535 файлів пишемо й читаємо за стандартом — додаткове поле 0x0001 у заголовках
 * і записи «ZIP64 end of central directory». Поки все вміщується у звичайні поля, файл виходить таким самим, як і
 * був: ZIP64 з'являється лише там, де без нього не обійтись, тож малі копії та посилки читають і старі версії Ovid.
 */

export type ZipErrorCode = 'not-zip' | 'corrupt' | 'unsupported';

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
const END64_SIG = 0x06064b50;
const LOCATOR64_SIG = 0x07064b50;
/** Ідентифікатор додаткового поля ZIP64 */
const ZIP64_EXTRA = 0x0001;
const UTF8_NAMES = 0x0800;
/** Значення, що не вміщується у 2 чи 4 байти, записують як «усі одиниці», а справжнє — у записі ZIP64 */
const MAX16 = 0xffff;
const MAX32 = 0xffffffff;
const TWO32 = 0x100000000;
const END_SIZE = 22;
const END64_SIZE = 56;
const LOCATOR64_SIZE = 20;
const CENTRAL_MIN = 46;
const VERSION_PLAIN = 20;
const VERSION_ZIP64 = 45;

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

/** 8 байтів у JS-числі: точно до 2^53 — для файлів і зсувів цього більш ніж досить */
function setU64(view: DataView, pos: number, value: number): void {
  view.setUint32(pos, value % TWO32, true);
  view.setUint32(pos + 4, Math.floor(value / TWO32), true);
}

function getU64(view: DataView, pos: number): number {
  const high = view.getUint32(pos + 4, true);
  // від 2^53 це вже не розмір чи зсув у файлі, а сміття
  if (high >= 0x200000) throw new ZipError('corrupt');
  return high * TWO32 + view.getUint32(pos, true);
}

export interface ZipWriterOptions {
  /**
   * З якого значення розмір чи зсув ідуть у ZIP64. За стандартом — 0xFFFFFFFF (те, що не вміщується в 4 байти);
   * менше число потрібне лише тестам, щоб перевірити ZIP64 на кількох байтах, а не на чотирьох гігабайтах.
   */
  zip64At?: number;
}

/** Збирає ZIP по файлу: add(...) кожного, наприкінці finish() — готовий Blob */
export class ZipWriter {
  private parts: Blob[] = [];
  private central: Uint8Array[] = [];
  private offset = 0;
  private readonly stamp: { time: number; date: number };
  private readonly zip64At: number;

  constructor(date: Date = new Date(), options: ZipWriterOptions = {}) {
    this.stamp = dosDateTime(date);
    this.zip64At = Math.max(0, Math.min(options.zip64At ?? MAX32, MAX32));
  }

  /** Скільки файлів уже додано */
  get count(): number {
    return this.central.length;
  }

  /** Скільки байтів файлів і заголовків уже записано (без каталогу в кінці) */
  get size(): number {
    return this.offset;
  }

  add(name: string, data: Uint8Array | ArrayBuffer | string): void {
    const bytes = toBytes(data);
    const nameBytes = encoder.encode(name);
    const size = bytes.byteLength;
    // розмір файлу, що не вміщується в 4 байти, — у додатковому полі (локального й центрального заголовків);
    // зсув файлу в архіві — у додатковому полі центрального
    const bigSize = size >= this.zip64At;
    const bigOffset = this.offset >= this.zip64At;
    const crc = crc32(bytes);
    const { time, date } = this.stamp;

    // у локальному заголовку поле ZIP64 несе обидва розміри разом (так велить стандарт)
    const localExtra = bigSize ? 4 + 16 : 0;
    const localSize = 30 + nameBytes.length + localExtra;
    const local = new Uint8Array(localSize);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, LOCAL_SIG, true);
    lv.setUint16(4, bigSize ? VERSION_ZIP64 : VERSION_PLAIN, true);
    lv.setUint16(6, UTF8_NAMES, true);
    lv.setUint16(8, 0, true); // STORE
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, bigSize ? MAX32 : size, true);
    lv.setUint32(22, bigSize ? MAX32 : size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, localExtra, true);
    local.set(nameBytes, 30);
    if (bigSize) {
      const at = 30 + nameBytes.length;
      lv.setUint16(at, ZIP64_EXTRA, true);
      lv.setUint16(at + 2, 16, true);
      setU64(lv, at + 4, size);
      setU64(lv, at + 12, size);
    }
    // Blob копіює байти у своє сховище: масив книжки після цього можна відпускати
    this.parts.push(new Blob([local, bytes]));

    // у центральному — лише ті поля, що не вмістились (порядок стандартом визначений: розмір, стиснений розмір, зсув)
    const extraData = (bigSize ? 16 : 0) + (bigOffset ? 8 : 0);
    const centralExtra = extraData ? 4 + extraData : 0;
    const entry = new Uint8Array(CENTRAL_MIN + nameBytes.length + centralExtra);
    const cv = new DataView(entry.buffer);
    const version = extraData ? VERSION_ZIP64 : VERSION_PLAIN;
    cv.setUint32(0, CENTRAL_SIG, true);
    cv.setUint16(4, version, true);
    cv.setUint16(6, version, true);
    cv.setUint16(8, UTF8_NAMES, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, bigSize ? MAX32 : size, true);
    cv.setUint32(24, bigSize ? MAX32 : size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, centralExtra, true);
    cv.setUint32(42, bigOffset ? MAX32 : this.offset, true);
    entry.set(nameBytes, CENTRAL_MIN);
    if (centralExtra) {
      let at = CENTRAL_MIN + nameBytes.length;
      cv.setUint16(at, ZIP64_EXTRA, true);
      cv.setUint16(at + 2, extraData, true);
      at += 4;
      if (bigSize) {
        setU64(cv, at, size);
        setU64(cv, at + 8, size);
        at += 16;
      }
      if (bigOffset) setU64(cv, at, this.offset);
    }
    this.central.push(entry);

    this.offset += localSize + size;
  }

  /** type — тип Blob: файл зі своїм розширенням (копія .ovbak, посилка .ovd) не мусить зватися архівом */
  finish(type = 'application/zip'): Blob {
    const centralSize = this.central.reduce((n, e) => n + e.length, 0);
    const count = this.central.length;
    const tail: Uint8Array[] = [];
    // каталог не вміщується у звичайний кінцевий запис — перед ним кладемо запис ZIP64 і вказівник на нього
    const zip64End = count >= MAX16 || centralSize >= this.zip64At || this.offset >= this.zip64At;
    if (zip64End) {
      const record = new Uint8Array(END64_SIZE + LOCATOR64_SIZE);
      const rv = new DataView(record.buffer);
      rv.setUint32(0, END64_SIG, true);
      setU64(rv, 4, END64_SIZE - 12); // скільки байтів запису далі
      rv.setUint16(12, VERSION_ZIP64, true);
      rv.setUint16(14, VERSION_ZIP64, true);
      rv.setUint32(16, 0, true); // диск із цим записом
      rv.setUint32(20, 0, true); // диск, де починається каталог
      setU64(rv, 24, count);
      setU64(rv, 32, count);
      setU64(rv, 40, centralSize);
      setU64(rv, 48, this.offset);
      rv.setUint32(END64_SIZE, LOCATOR64_SIG, true);
      rv.setUint32(END64_SIZE + 4, 0, true); // диск із записом ZIP64
      setU64(rv, END64_SIZE + 8, this.offset + centralSize); // де цей запис починається
      rv.setUint32(END64_SIZE + 16, 1, true); // дисків усього
      tail.push(record);
    }
    const end = new Uint8Array(END_SIZE);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, END_SIG, true);
    ev.setUint16(8, Math.min(count, MAX16), true);
    ev.setUint16(10, Math.min(count, MAX16), true);
    ev.setUint32(12, centralSize >= this.zip64At ? MAX32 : centralSize, true);
    ev.setUint32(16, this.offset >= this.zip64At ? MAX32 : this.offset, true);
    tail.push(end);
    return new Blob([...this.parts, ...this.central, ...tail], { type });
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

/** Тіло додаткового поля із заданим ідентифікатором: [початок, довжина] або null */
function findExtra(view: DataView, start: number, length: number, id: number): [number, number] | null {
  const end = start + length;
  let p = start;
  while (p + 4 <= end) {
    const size = view.getUint16(p + 2, true);
    if (p + 4 + size > end) throw new ZipError('corrupt');
    if (view.getUint16(p, true) === id) return [p + 4, size];
    p += 4 + size;
  }
  return null;
}

/** Зміст архіву — з центрального каталогу наприкінці файлу (самі файли не читаємо) */
export async function listZip(blob: Blob): Promise<ZipEntry[]> {
  // кінцевий запис може мати коментар до 65 535 байтів, а перед ним — вказівник на запис ZIP64
  const tailSize = Math.min(blob.size, END_SIZE + LOCATOR64_SIZE + 0xffff);
  if (tailSize < END_SIZE) throw new ZipError('not-zip');
  const tail = new DataView(await readBlobBytes(blob.slice(blob.size - tailSize)));
  let end = -1;
  for (let i = tailSize - END_SIZE; i >= 0; i--) {
    if (tail.getUint32(i, true) === END_SIG) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new ZipError('not-zip');
  let count = tail.getUint16(end + 10, true);
  let centralSize = tail.getUint32(end + 12, true);
  let centralOffset = tail.getUint32(end + 16, true);
  if (count === MAX16 || centralSize === MAX32 || centralOffset === MAX32) {
    // ZIP64: справжні числа — в окремому записі, на який указує вказівник просто перед кінцевим записом
    const at = end - LOCATOR64_SIZE;
    if (at < 0 || tail.getUint32(at, true) !== LOCATOR64_SIG) throw new ZipError('corrupt');
    const recordAt = getU64(tail, at + 8);
    if (recordAt + END64_SIZE > blob.size) throw new ZipError('corrupt');
    const record = new DataView(await readBlobBytes(blob.slice(recordAt, recordAt + END64_SIZE)));
    if (record.byteLength < END64_SIZE || record.getUint32(0, true) !== END64_SIG) throw new ZipError('corrupt');
    if (count === MAX16) count = getU64(record, 32);
    if (centralSize === MAX32) centralSize = getU64(record, 40);
    if (centralOffset === MAX32) centralOffset = getU64(record, 48);
  }
  // кожен запис каталогу — щонайменше 46 байтів: більше файлів, ніж вміщує каталог, бути не може
  if (centralOffset + centralSize > blob.size || count * CENTRAL_MIN > centralSize) throw new ZipError('corrupt');

  const central = new DataView(await readBlobBytes(blob.slice(centralOffset, centralOffset + centralSize)));
  const decoder = new TextDecoder();
  const entries: ZipEntry[] = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + CENTRAL_MIN > central.byteLength || central.getUint32(p, true) !== CENTRAL_SIG) throw new ZipError('corrupt');
    const nameLength = central.getUint16(p + 28, true);
    const extraLength = central.getUint16(p + 30, true);
    const commentLength = central.getUint16(p + 32, true);
    if (p + CENTRAL_MIN + nameLength + extraLength > central.byteLength) throw new ZipError('corrupt');
    let size = central.getUint32(p + 24, true);
    let compressedSize = central.getUint32(p + 20, true);
    let offset = central.getUint32(p + 42, true);
    if (size === MAX32 || compressedSize === MAX32 || offset === MAX32) {
      // у полі ZIP64 — лише ті з трьох значень, що не вмістились, у порядку: розмір, стиснений розмір, зсув
      const extra = findExtra(central, p + CENTRAL_MIN + nameLength, extraLength, ZIP64_EXTRA);
      if (!extra) throw new ZipError('corrupt');
      let q = extra[0];
      const stop = extra[0] + extra[1];
      const next = (): number => {
        if (q + 8 > stop) throw new ZipError('corrupt');
        q += 8;
        return getU64(central, q - 8);
      };
      if (size === MAX32) size = next();
      if (compressedSize === MAX32) compressedSize = next();
      if (offset === MAX32) offset = next();
    }
    entries.push({
      name: decoder.decode(new Uint8Array(central.buffer, central.byteOffset + p + CENTRAL_MIN, nameLength)),
      method: central.getUint16(p + 10, true),
      crc: central.getUint32(p + 16, true),
      compressedSize,
      size,
      offset,
    });
    p += CENTRAL_MIN + nameLength + extraLength + commentLength;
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
