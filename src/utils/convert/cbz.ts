import JSZip from 'jszip';
import type { BookChapter, BookResource, ConvertedBook } from './types';
import { baseName, escapeXml, extFromMediaType, naturalCompare, sniffImageType, uniqueName } from './util';

const IMAGE_EXT = /\.(jpe?g|png|gif|webp|bmp)$/i;

/** Метадані з ComicInfo.xml (Title, Series, Writer), якщо він є. */
async function comicInfo(zip: JSZip): Promise<{ title: string; author: string }> {
  const name = Object.keys(zip.files).find((n) => /(^|\/)comicinfo\.xml$/i.test(n));
  if (!name) return { title: '', author: '' };
  const xml = new DOMParser().parseFromString(await zip.files[name].async('string'), 'application/xml');
  const text = (tag: string) => (xml.getElementsByTagName(tag)[0]?.textContent || '').trim();
  const series = text('Series');
  const title = text('Title');
  return { title: series && title ? `${series}. ${title}` : series || title, author: text('Writer') };
}

/** CBZ (zip із зображеннями) → книжка: кожна сторінка комікса — окремий файл із однією картинкою. */
export async function cbzToBook(bytes: Uint8Array, fileName = 'comic.cbz'): Promise<ConvertedBook> {
  const zip = await JSZip.loadAsync(bytes);
  const names = Object.keys(zip.files)
    .filter((n) => !zip.files[n].dir && IMAGE_EXT.test(n) && !/(^|\/)(__macosx|\.)/i.test(n))
    .sort(naturalCompare);
  if (names.length === 0) throw new Error('CBZ: у архіві немає зображень');

  const resources: BookResource[] = [];
  const chapters: BookChapter[] = [];
  const used = new Set<string>();

  for (let i = 0; i < names.length; i++) {
    const data = await zip.files[names[i]].async('uint8array');
    const type = sniffImageType(data);
    if (!type) continue;
    const name = uniqueName(`p${String(i + 1).padStart(4, '0')}.${extFromMediaType(type)}`, used);
    resources.push({ name, mediaType: type, data });
    chapters.push({ title: '', body: `<div><img src="images/${escapeXml(name)}" alt=""/></div>` });
  }
  if (resources.length === 0) throw new Error('CBZ: жодне зображення не розпізнано');

  const info = await comicInfo(zip);
  return {
    title: info.title || baseName(fileName),
    author: info.author,
    language: 'uk',
    cover: resources[0],
    chapters,
    resources,
  };
}
