import { buildEpub } from './epubWriter';
import { detectFormat } from './detect';
import type { BookFormat, ConvertedBook } from './types';

export { detectFormat } from './detect';
export type { BookFormat } from './types';

/** Розширення, які пропонує вікно вибору файлу. */
export const SUPPORTED_ACCEPT =
  '.epub,.pdf,.fb2,.fb2.zip,.zip,.mobi,.azw,.azw3,.kf8,.prc,.txt,.html,.htm,.xhtml,.docx,.cbz,application/pdf,application/epub+zip';

/** Назва для людини. */
export const FORMAT_NAMES: Record<BookFormat, string> = {
  epub: 'EPUB',
  pdf: 'PDF',
  fb2: 'FB2',
  fb2zip: 'FB2 (zip)',
  mobi: 'MOBI',
  azw3: 'AZW3',
  txt: 'TXT',
  html: 'HTML',
  docx: 'DOCX',
  cbz: 'CBZ',
};

/** Розбір формату в книжку (без запису EPUB). EPUB і PDF сюди не потрапляють. */
export async function parseToBook(fileName: string, bytes: Uint8Array, format: BookFormat): Promise<ConvertedBook> {
  switch (format) {
    case 'fb2': {
      const { fb2ToBook } = await import('./fb2');
      return fb2ToBook(bytes, fileName);
    }
    case 'fb2zip': {
      const { fb2ZipToBook } = await import('./fb2');
      return fb2ZipToBook(bytes, fileName);
    }
    case 'txt': {
      const { txtToBook } = await import('./txt');
      return txtToBook(bytes, fileName);
    }
    case 'html': {
      const { htmlToBook } = await import('./html');
      return htmlToBook(bytes, fileName);
    }
    case 'docx': {
      const { docxToBook } = await import('./docx');
      return docxToBook(bytes, fileName);
    }
    case 'cbz': {
      const { cbzToBook } = await import('./cbz');
      return cbzToBook(bytes, fileName);
    }
    case 'mobi':
    case 'azw3': {
      const { mobiToBook } = await import('./mobi');
      return mobiToBook(bytes, fileName, format === 'azw3');
    }
    default:
      throw new Error(`Формат ${format} не потребує перетворення`);
  }
}

export interface Converted {
  epub: ArrayBuffer;
  format: BookFormat;
  title: string;
  author: string;
}

/** Будь-який підтримуваний формат, окрім EPUB і PDF, → EPUB. */
export async function convertToEpub(fileName: string, buffer: ArrayBuffer, format?: BookFormat): Promise<Converted> {
  const bytes = new Uint8Array(buffer);
  const fmt = format ?? (await detectFormat(fileName, bytes));
  if (!fmt) throw new Error('Невідомий формат файлу');
  const book = await parseToBook(fileName, bytes, fmt);
  return { epub: await buildEpub(book), format: fmt, title: book.title, author: book.author };
}
