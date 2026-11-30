/**
 * Список позначок книжки (шухляда «Нотатки в книжці») і їх експорт у текстовий файл (Markdown).
 * Порядок — як у книжці, групи — за розділами змісту. Без DOM — щоб тестувати.
 */
import type { TocItem } from '../../db';
import type { Annotation } from './annotations';

export type NotesFilter = 'all' | Annotation['kind'];

const orderInPage = (a: Annotation) => (a.kind === 'ink' ? Number.MAX_SAFE_INTEGER : a.start);

/** Позначки в порядку книжки: сторінка, місце в тексті (штрихи ручки — після тексту сторінки), час */
export function sortAnnotations(list: Annotation[]): Annotation[] {
  return [...list].sort((a, b) => a.page - b.page || orderInPage(a) - orderInPage(b) || a.createdAt - b.createdAt);
}

/** Назва розділу для сторінки: останній запис змісту, що починається не пізніше неї; null — до першого розділу */
export function chapterLabelAt(toc: TocItem[] | undefined, page: number): string | null {
  let best: { start: number; label: string } | null = null;
  for (const item of toc ?? []) {
    if (item.pageNumber == null) continue;
    const start = item.pageNumber - 1;
    if (start <= page && (!best || start >= best.start)) best = { start, label: item.label };
  }
  return best?.label ?? null;
}

export interface NotesGroup {
  /** Розділ; null — позначки до першого розділу */
  label: string | null;
  items: Annotation[];
}

/** Позначки, згруповані за розділами, у порядку книжки */
export function groupByChapter(list: Annotation[], toc: TocItem[] | undefined): NotesGroup[] {
  const groups: NotesGroup[] = [];
  for (const a of sortAnnotations(list)) {
    const label = chapterLabelAt(toc, a.page);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(a);
    else groups.push({ label, items: [a] });
  }
  return groups;
}

/** Цитата в один рядок: абзаци й переноси — пробілом, задовга — з «…» */
export function oneLine(text: string, max = 160): string {
  const s = text.replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

export interface NotesExportLabels {
  page: (n: number) => string;
  kinds: Record<Exclude<Annotation['kind'], 'ink'>, string>;
  ink: string;
  beforeChapters: string;
}

/**
 * Усі позначки книжки одним Markdown-файлом: розділ за розділом, кожна — сторінка, вид, цитата й нотатка.
 * quote — цитата позначки так, як вона в книжці (не зведена для пошуку).
 */
export function notesMarkdown(
  bookTitle: string,
  author: string | undefined,
  groups: NotesGroup[],
  quote: (a: Annotation) => string,
  labels: NotesExportLabels
): string {
  const lines: string[] = [`# ${bookTitle}`];
  if (author) lines.push('', `_${author}_`);
  for (const g of groups) {
    lines.push('', `## ${g.label ?? labels.beforeChapters}`, '');
    for (const a of g.items) {
      if (a.kind === 'ink') {
        lines.push(`- ${labels.page(a.page + 1)} · ${labels.ink}`);
        continue;
      }
      lines.push(`- ${labels.page(a.page + 1)} · ${labels.kinds[a.kind]} — «${oneLine(quote(a), 2000)}»`);
      const note = a.kind === 'note' ? a.note?.trim() : '';
      if (note) for (const l of note.split(/\r?\n/)) lines.push(`  > ${l}`);
    }
  }
  return `${lines.join('\n')}\n`;
}
