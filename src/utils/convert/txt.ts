import type { BookChapter, ConvertedBook } from './types';
import { baseName, decodeText, escapeXml } from './util';

/** Числівники словами: «Розділ перший», «Part One». Лише відомі слова, щоб «Книга лежала на столі» не став заголовком. */
const NUMBER_WORD =
  '(?:перш|друг|трет|четверт|п.ят|шост|сьом|восьм|дев.ят|десят|одинадцят|дванадцят|один|два|три|чотири|шість|сім|вісім|' +
  'one|two|three|four|five|six|seven|eight|nine|ten|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)' +
  '[\\p{L}]*';
const HEADING_WORD = new RegExp(
  `^(?:розділ|глава|частина|книга|том|chapter|part|book|volume|акт|act)\\s+(?:[ivxlcdm]+|\\d+|${NUMBER_WORD})(?![\\p{L}\\d])`,
  'iu'
);

/** Рядок схожий на заголовок розділу: «Розділ 3», «Глава II. Назва», «Chapter 5», «Part One», «Пролог». */
export function looksLikeChapterHeading(line: string): boolean {
  const t = line.trim();
  if (!t || t.length > 90) return false;
  if (HEADING_WORD.test(t)) return true;
  return /^(пролог|епілог|вступ|передмова|післямова|анотація|prologue|epilogue|preface|foreword|afterword|introduction)\.?$/i.test(t);
}

/** Окремий рядок з одного числа («12», «IV») — іноді так позначають розділи. */
const isBareNumberLine = (line: string) => /^\s*([0-9]{1,3}|[IVXLC]{1,7})\.?\s*$/.test(line);

const ENDS_SENTENCE = /[.!?…:;»"”)]\s*$/;

function detectLanguage(text: string): string {
  const sample = text.slice(0, 5000);
  const cyr = (sample.match(/[Ѐ-ӿ]/g) || []).length;
  const lat = (sample.match(/[A-Za-z]/g) || []).length;
  if (cyr > lat) return /[іїєґІЇЄҐ]/.test(sample) ? 'uk' : 'ru';
  return 'en';
}

interface Para {
  text: string;
  /** Абзац складався з кількох коротких рядків (вірші, діалоги) — зберігаємо розриви */
  lines: string[];
}

function toParagraphs(text: string): Para[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const nonEmpty = lines.filter((l) => l.trim()).length;
  const blank = lines.length - nonEmpty;
  const blankSeparated = nonEmpty > 0 && blank / lines.length > 0.12;

  const out: Para[] = [];
  if (!blankSeparated) {
    // кожен непорожній рядок — окремий абзац
    lines.forEach((l) => {
      const t = l.trim();
      if (t) out.push({ text: t, lines: [t] });
    });
    return out;
  }

  let cur: string[] = [];
  const flush = () => {
    if (cur.length) out.push({ text: cur.join(' ').replace(/\s+/g, ' ').trim(), lines: cur.map((c) => c.trim()) });
    cur = [];
  };
  lines.forEach((l) => (l.trim() ? cur.push(l) : flush()));
  flush();
  return out;
}

function paraHtml(p: Para): string {
  // жорстко перенесений прозовий текст склеюємо; короткі рядки (вірші) лишаємо як є
  const avg = p.lines.reduce((s, l) => s + l.length, 0) / Math.max(1, p.lines.length);
  if (p.lines.length > 1 && avg < 48 && p.lines.every((l) => l.length < 70)) {
    return `<p>${p.lines.map(escapeXml).join('<br/>')}</p>`;
  }
  return `<p>${escapeXml(p.text)}</p>`;
}

/** Звичайний текст → книжка: розділи за заголовками «Розділ N» / «Глава» / «Chapter», решта — суцільний текст. */
export function txtToBook(bytes: Uint8Array, fileName = 'book.txt'): ConvertedBook {
  const text = decodeText(bytes);
  const paras = toParagraphs(text);
  const title = baseName(fileName);

  const numberHeadings = paras.filter((p) => isBareNumberLine(p.text)).length >= 3;
  const isHeading = (p: Para) => p.lines.length === 1 && (looksLikeChapterHeading(p.text) || (numberHeadings && isBareNumberLine(p.text)));

  const chapters: BookChapter[] = [];
  let current: { title: string; html: string[] } | null = null;
  const push = () => {
    if (current && current.html.length) {
      const head = current.title ? `<h1>${escapeXml(current.title)}</h1>` : '';
      chapters.push({ title: current.title, body: head + current.html.join('') });
    }
  };

  for (let i = 0; i < paras.length; i++) {
    const p = paras[i];
    if (isHeading(p)) {
      push();
      let heading = p.text;
      // «Розділ 1» + наступний короткий абзац без крапки — це двохрядкова назва
      const next = paras[i + 1];
      if (
        next &&
        next.lines.length === 1 &&
        next.text.length <= 60 &&
        !ENDS_SENTENCE.test(next.text) &&
        !isHeading(next) &&
        /^(розділ|глава|частина|chapter|part)\s+([ivxlcdm]+|\d+)\.?$/i.test(p.text.trim())
      ) {
        heading = `${p.text.replace(/\.$/, '')}. ${next.text}`;
        i++;
      }
      current = { title: heading, html: [] };
    } else {
      if (!current) current = { title: '', html: [] };
      current.html.push(paraHtml(p));
    }
  }
  push();

  // Жодного заголовка: суцільний текст однією главою з назвою книжки
  if (chapters.length === 1 && !chapters[0].title) chapters[0].title = title;
  if (chapters.length === 0) chapters.push({ title, body: '<p></p>' });

  return { title, author: '', language: detectLanguage(text), chapters, resources: [] };
}
