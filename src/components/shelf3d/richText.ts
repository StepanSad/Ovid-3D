/**
 * Курсив, жирний і маркери приміток усередині абзаців.
 *
 * Рядки сторінок — прості рядки, і рушій верстки (розбиття на рядки, переноси, вирівнювання) працює зі словами-токенами.
 * Щоб не переписувати його, стиль слова кодується керівними символами з приватної області Unicode: початок (U+E001…U+E007,
 * код — сума бітів стилю) і кінець (U+E000). Кожен токен лишається САМОДОСТАТНІМ: «початок слово кінець». Слово без
 * стилю — звичайний рядок. Так вираз «один добрий меч» у курсиві — це три окремі токени, кожен зі своїм початком і
 * кінцем; їх можна переносити, розтягувати й малювати незалежно.
 *
 * Біти стилю: 1 — курсив, 2 — жирний, 4 — маркер примітки (малі піднесені цифри в тексті). Маркер примітки стоїть упритул
 * до слова («Пейшенс¹»), тож токен із маркером складається з кількох сегментів: слово й маркер. Такі токени не
 * переносяться (див. hasNoteMarker).
 *
 * Файл без залежностей від DOM/canvas — щоб його можна було тестувати. Керівні символи тут будуються з кодів, а не
 * пишуться літерально: невидимі символи в коді легко зіпсувати.
 */

const PUA = 0xe000;
const mark = (n: number) => String.fromCharCode(PUA + n);

export const STYLE_END = mark(0);
export const STYLE_ITALIC = 1;
export const STYLE_BOLD = 2;
/** Маркер примітки: малий піднесений підпис («1», «*») */
export const STYLE_NOTE = 4;

const NBSP = ' ';
const START_CHARS = ['', mark(1), mark(2), mark(3), mark(4), mark(5), mark(6), mark(7)];
const START_RE = new RegExp(`[${mark(1)}-${mark(7)}]`);
const NOTE_START_RE = new RegExp(`[${mark(4)}-${mark(7)}]`);
const ANY_MARK_RE = new RegExp(`[${mark(0)}-${mark(7)}]`, 'g');
/** Знаки, що прилипають до слова зліва: після маркера примітки вони не відриваються від нього пробілом */
const CLOSING_PUNCTUATION_RE = /[,.;:!?)\]»”’…]/;

/** Є в рядку хоч один стилізований фрагмент */
export function hasStyles(s: string): boolean {
  return START_RE.test(s);
}

/** Є в рядку (чи токені) маркер примітки */
export function hasNoteMarker(s: string): boolean {
  return NOTE_START_RE.test(s);
}

/** Прибирає керівні символи — звичайний текст (для переносів, пошуку, заголовків) */
export function stripStyles(s: string): string {
  return s.replace(ANY_MARK_RE, '');
}

/** Загортає слово в самодостатній стилізований токен (style 0 — без змін) */
export function wrapStyled(core: string, style: number): string {
  const st = style & 7;
  return st ? START_CHARS[st] + core + STYLE_END : core;
}

/**
 * Розбирає самодостатній токен на слово й стиль; рядок без керівних символів — стиль 0.
 * Токен із кількома сегментами (слово + маркер примітки) так розбирати не можна — його лишають як є (hasNoteMarker).
 */
export function unwrapStyled(token: string): { core: string; style: number } {
  const code = token.charCodeAt(0) - PUA;
  if (code >= 1 && code <= 7) {
    const end = token.lastIndexOf(STYLE_END);
    return { core: token.slice(1, end > 0 ? end : undefined), style: code };
  }
  return { core: token, style: 0 };
}

export interface StyledSegment {
  text: string;
  style: number;
}

/** Ділить рядок (слово чи ціле речення) на фрагменти за стилем. Пробіли між токенами лишаються звичайним текстом. */
export function segmentsOf(s: string): StyledSegment[] {
  if (!hasStyles(s)) return [{ text: s, style: 0 }];
  const out: StyledSegment[] = [];
  let style = 0;
  let buf = '';
  const flush = () => {
    if (buf) out.push({ text: buf, style });
    buf = '';
  };
  for (const ch of s) {
    const code = ch.charCodeAt(0) - PUA;
    if (code >= 1 && code <= 7) {
      flush();
      style = code;
    } else if (code === 0) {
      flush();
      style = 0;
    } else {
      buf += ch;
    }
  }
  flush();
  return out;
}

/** Скільки маркерів приміток у рядку (кожен маркер — окремий сегмент) */
export function countNotes(s: string): number {
  if (!hasNoteMarker(s)) return 0;
  let n = 0;
  for (const seg of segmentsOf(s)) if (seg.style & STYLE_NOTE) n++;
  return n;
}

/** Фрагмент тексту з власним стилем: підсумовує стиль слова з кількох фрагментів («Д» + курсив «жаппо») */
export interface StyledChunk {
  text: string;
  style: number;
  /** Це <br> (жорсткий розрив рядка). Текст такого фрагмента — пробіл, тож без розбиття він просто розділяє слова. */
  br?: boolean;
  /** Це посилання на примітку; text — її підпис («1»). Число — номер примітки серед приміток абзацу. */
  note?: number;
}

/**
 * Ділить фрагменти абзацу за <br>: абзаци → рядки → фрагменти. Один <br> — розрив рядка всередині абзацу (вірші,
 * адреси, вихідні дані); два й більше підряд — порожній рядок, тобто розрив абзацу. Порожні рядки й абзаци відкидаються.
 */
export function splitAtBreaks(chunks: StyledChunk[]): StyledChunk[][][] {
  const hasText = (seg: StyledChunk[]) => seg.some((c) => c.text.trim());
  const paragraphs: StyledChunk[][][] = [];
  let lines: StyledChunk[][] = [];
  let cur: StyledChunk[] = [];
  let breaks = 0; // скільки <br> підряд стоїть перед поточним місцем

  for (const chunk of chunks) {
    if (chunk.br) {
      breaks++;
      if (hasText(cur)) lines.push(cur);
      cur = [];
      continue;
    }
    if (breaks >= 2 && !hasText(cur) && chunk.text.trim() && lines.length > 0) {
      paragraphs.push(lines);
      lines = [];
    }
    if (chunk.text.trim()) breaks = 0;
    cur.push(chunk);
  }
  if (hasText(cur)) lines.push(cur);
  if (lines.length > 0) paragraphs.push(lines);
  return paragraphs;
}

/**
 * Збирає рядок зі слів і стилізованих фрагментів. Фрагменти без пробілу між ними належать одному слову
 * («Д» звичайним + «жаппо» курсивом = одне слово); його стиль — той, що має більше літер (рівність — курсив).
 * Повертає текст, у якому стилізовані слова вже загорнуті в самодостатні токени, а слова розділені пробілом.
 *
 * Посилання на примітку стає маркером (STYLE_NOTE). Маркер завжди приклеюється до попереднього слова (пробіл перед ним
 * у джерелі — лише слід розмітки: у друці маркер стоїть упритул), а слово, що йде за ним упритул («Пейшенс[1],»), чи
 * розділовий знак, відділений від нього пробілом («слово[1] , далі»), — до маркера: в одному токені, без пробілів між ними.
 */
export function chunksToRichText(chunks: StyledChunk[]): string {
  const words: string[] = [];
  let letters = [0, 0, 0, 0]; // кількість символів за стилем (курсив/жирний)
  let core = '';
  let glueNext = false; // наступне слово без пробілу склеюється з попереднім токеном (після маркера примітки)
  let afterMarker = false; // від маркера примітки до цього місця лише пропуски

  const push = (token: string, glue: boolean) => {
    if (glue && words.length > 0) words[words.length - 1] += token;
    else words.push(token);
  };
  const finish = () => {
    if (!core) return;
    let best = 0;
    let max = letters[0];
    for (let st = 1; st <= 3; st++) {
      if (letters[st] >= max && letters[st] > 0) {
        best = st;
        max = letters[st];
      }
    }
    push(wrapStyled(core, best), glueNext);
    glueNext = false;
    core = '';
    letters = [0, 0, 0, 0];
  };

  for (const chunk of chunks) {
    if (chunk.note !== undefined) {
      finish();
      const label = chunk.text.replace(/\s+/g, '');
      if (label) {
        push(wrapStyled(label, STYLE_NOTE), true);
        glueNext = true;
        afterMarker = true;
      }
      continue;
    }
    const st = chunk.style & 3;
    for (const ch of chunk.text) {
      if (/\s/.test(ch) && ch !== NBSP) {
        finish();
        glueNext = false;
      } else {
        // кома чи крапка після маркера через пробіл («слово[1] , далі») належить слову, а не стоїть сама
        if (afterMarker && CLOSING_PUNCTUATION_RE.test(ch)) glueNext = true;
        afterMarker = false;
        core += ch;
        letters[st]++;
      }
    }
  }
  finish();
  return words.join(' ');
}

/**
 * Приводить токен до самодостатнього вигляду: після склеювання коротких слів NBSP усередині токена можуть опинитись
 * різні стилі («в» + курсивне «лісі»). Тоді весь токен отримує стиль більшості символів. Маркери приміток при цьому
 * лишаються окремими сегментами зі своїм стилем: нормалізується лише решта токена.
 */
export function normalizeToken(token: string): string {
  if (!hasStyles(token)) return token.replace(ANY_MARK_RE, '');
  const segs = segmentsOf(token);
  const majority = (parts: StyledSegment[]): number => {
    const counts = [0, 0, 0, 0];
    for (const seg of parts) counts[seg.style & 3] += seg.text.length;
    let best = 0;
    let max = counts[0];
    for (let st = 1; st <= 3; st++) {
      if (counts[st] >= max && counts[st] > 0) {
        best = st;
        max = counts[st];
      }
    }
    return best;
  };

  if (segs.some((s) => s.style & STYLE_NOTE)) {
    const best = majority(segs.filter((s) => !(s.style & STYLE_NOTE)));
    let out = '';
    let run = '';
    for (const seg of segs) {
      if (seg.style & STYLE_NOTE) {
        if (run) out += wrapStyled(run, best);
        run = '';
        out += wrapStyled(seg.text, seg.style);
      } else {
        run += seg.text;
      }
    }
    if (run) out += wrapStyled(run, best);
    return out;
  }

  if (segs.length === 1 && segs[0].style > 0) return wrapStyled(segs[0].text, segs[0].style);
  return wrapStyled(
    segs.map((s) => s.text).join(''),
    majority(segs)
  );
}

/** кінець токена + початок такого самого токена одразу за ним (лише курсив/жирний: маркери приміток не склеюються) */
const SAME_STYLE_NEIGHBOURS_RE = new RegExp(`([${mark(1)}-${mark(3)}])([^${mark(0)}-${mark(7)}]*)${mark(0)}\\1`, 'g');
/** токен стилю, за яким у кінці рядка стоїть дефіс переносу */
const STYLED_HYPHEN_RE = new RegExp(`([${mark(1)}-${mark(3)}])([^${mark(0)}-${mark(7)}]*)${mark(0)}-$`);

/**
 * Склеює сусідні токени одного стилю в один: після переносів слово лишається набором самодостатніх шматків
 * (`про` `да` `вати`), які без розриву рядка стоять упритул. Малювати їх одним фрагментом дешевше й надійніше.
 * Дефіс переносу в кінці рядка переходить у стиль слова, до якого належить.
 */
export function mergeStyleRuns(line: string): string {
  if (!hasStyles(line)) return line;
  let prev: string;
  let out = line;
  do {
    prev = out;
    out = out.replace(SAME_STYLE_NEIGHBOURS_RE, '$1$2');
  } while (out !== prev);
  return out.replace(STYLED_HYPHEN_RE, `$1$2-${STYLE_END}`);
}

/** Шрифт для стилю: base — звичайний, решта — готові рядки шрифтів (див. PAGE_FRAME) */
export interface StyleFonts {
  normal: string;
  italic: string;
  bold: string;
  boldItalic: string;
  /** Шрифт маркера примітки (малий); без нього маркер малюється звичайним шрифтом */
  note?: string;
  /** На скільки пікселів маркер піднято над базовою лінією */
  noteRaise?: number;
}

export function fontForStyle(fonts: StyleFonts, style: number): string {
  if (style & STYLE_NOTE) return fonts.note || fonts.normal;
  switch (style & 3) {
    case STYLE_ITALIC:
      return fonts.italic;
    case STYLE_BOLD:
      return fonts.bold;
    case STYLE_ITALIC | STYLE_BOLD:
      return fonts.boldItalic;
    default:
      return fonts.normal;
  }
}

/** Ширина рядка з урахуванням шрифтів стилів. `measure(font, text)` міряє звичайний текст заданим шрифтом. */
export function measureRich(s: string, fonts: StyleFonts, measure: (font: string, text: string) => number): number {
  if (!hasStyles(s)) return measure(fonts.normal, s);
  let w = 0;
  for (const seg of segmentsOf(s)) w += measure(fontForStyle(fonts, seg.style), seg.text);
  return w;
}
