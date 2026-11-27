import type { BookChapter, BookResource, ConvertedBook } from './types';
import { baseName, extFromMediaType, htmlToXhtmlBody, sniffImageType, uniqueName } from './util';
import { looksLikeChapterHeading } from './txt';

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Назва розділу: перший заголовок h1–h3 серед перших блоків, або короткий рядок «Розділ N». */
export function chapterTitleFromXhtml(xhtml: string): string {
  const doc = new DOMParser().parseFromString(`<body>${xhtml}</body>`, 'text/html');
  const blocks = Array.from(doc.body.children).slice(0, 4);
  for (const b of blocks) {
    const tag = b.tagName.toLowerCase();
    const text = clean(b.textContent || '');
    if (!text) continue;
    if (/^h[1-3]$/.test(tag) && text.length <= 120) return text;
    if (looksLikeChapterHeading(text)) return text;
    break; // перший змістовний блок — вже текст
  }
  return '';
}

/**
 * Шматки MOBI — це не обов'язково розділи (часто поділ за розміром). Шматок без заголовка приєднуємо до
 * попереднього, інакше кожен новий файл починав би нову сторінку посеред речення.
 */
export function mergeChunksIntoChapters(chunks: { title: string; body: string }[]): BookChapter[] {
  const out: BookChapter[] = [];
  chunks.forEach((c) => {
    if (!c.body.replace(/<[^>]+>/g, '').trim() && !/<img\b/.test(c.body)) return;
    if (!c.title && out.length > 0) out[out.length - 1].body += c.body;
    else out.push({ title: c.title, body: c.body });
  });
  return out;
}

async function fetchBlob(url: string): Promise<Uint8Array | null> {
  try {
    const res = await fetch(url);
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    return null;
  }
}

type Parser = {
  getMetadata(): { title: string; author: string[]; language: string };
  getSpine(): { id: string }[];
  loadChapter(id: string): { html: string } | undefined;
  getCoverImage(): string;
  destroy(): void;
};

/** Фабрики парсерів у порядку спроб: для .azw3 спершу KF8, для решти — MOBI. Створюються ліниво, по одному. */
async function parserFactories(bytes: Uint8Array, kf8First: boolean): Promise<(() => Promise<Parser | null>)[]> {
  const { initMobiFile, initKf8File } = await import('@lingo-reader/mobi-parser');
  const make = (fn: (b: Uint8Array) => Promise<unknown>) => async (): Promise<Parser | null> => {
    try {
      return (await fn(bytes)) as Parser;
    } catch {
      return null; // цей парсер не підійшов
    }
  };
  return kf8First ? [make(initKf8File), make(initMobiFile)] : [make(initMobiFile), make(initKf8File)];
}

/** MOBI / AZW / AZW3 (KF8) → книжка. */
export async function mobiToBook(bytes: Uint8Array, fileName = 'book.mobi', kf8First = false): Promise<ConvertedBook> {
  const factories = await parserFactories(bytes, kf8First);

  for (const create of factories) {
    const parser = await create();
    if (!parser) continue;
    try {
      const meta = parser.getMetadata();
      const resources: BookResource[] = [];
      const used = new Set<string>();
      const byUrl = new Map<string, string>();

      const addImage = async (url: string): Promise<string | null> => {
        const known = byUrl.get(url);
        if (known) return known;
        const data = await fetchBlob(url);
        if (!data) return null;
        const type = sniffImageType(data);
        if (!type) return null;
        const name = uniqueName(`img${resources.length + 1}.${extFromMediaType(type)}`, used);
        resources.push({ name, mediaType: type, data });
        byUrl.set(url, name);
        return name;
      };

      const chunks: { title: string; body: string }[] = [];
      for (const item of parser.getSpine()) {
        let loaded;
        try {
          loaded = parser.loadChapter(item.id);
        } catch {
          continue;
        }
        if (!loaded || !loaded.html || !loaded.html.trim()) continue;

        // картинки в MOBI-парсері — blob:-посилання; забираємо їхні байти й підміняємо src
        const urlSet = new Set<string>();
        const re = /(?:src|xlink:href)\s*=\s*["'](blob:[^"']+)["']/gi;
        let match: RegExpExecArray | null;
        while ((match = re.exec(loaded.html))) urlSet.add(match[1]);
        for (const u of Array.from(urlSet)) await addImage(u);

        const body = htmlToXhtmlBody(loaded.html, (src) => {
          const name = byUrl.get(src);
          return name ? `images/${name}` : null;
        });
        chunks.push({ title: chapterTitleFromXhtml(body), body });
      }

      const chapters = mergeChunksIntoChapters(chunks);
      if (chapters.length === 0) continue;

      let cover: BookResource | undefined;
      try {
        const coverUrl = parser.getCoverImage();
        if (coverUrl) {
          const data = await fetchBlob(coverUrl);
          const type = data && sniffImageType(data);
          if (data && type) cover = { name: `cover.${extFromMediaType(type)}`, mediaType: type, data };
        }
      } catch {
        /* обкладинки може не бути */
      }

      const title = clean(meta.title || '') || baseName(fileName);
      if (chapters.length === 1 && !chapters[0].title) chapters[0].title = title;
      return {
        title,
        author: (meta.author || []).map(clean).filter(Boolean).join(', '),
        language: (meta.language || 'uk').split('-')[0] || 'uk',
        cover,
        chapters,
        resources,
      };
    } finally {
      try {
        parser.destroy();
      } catch {
        /* вже звільнено */
      }
    }
  }
  throw new Error('MOBI: у файлі не знайдено тексту');
}
