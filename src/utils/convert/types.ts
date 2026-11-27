/** Спільні типи конвертерів: кожен формат перетворюється на ConvertedBook, а той — на EPUB. */

export interface BookResource {
  /** Ім'я файлу в OEBPS/images/ (латиниця, цифри, . _ -) */
  name: string;
  mediaType: string;
  data: Uint8Array;
}

export interface BookChapter {
  /** Назва для змісту; порожня — розділ без назви (не потрапить у зміст як окремий запис) */
  title: string;
  /** Вміст <body> у вигляді well-formed XHTML (посилання на картинки — `images/<name>`) */
  body: string;
}

export interface ConvertedBook {
  title: string;
  author: string;
  language: string;
  cover?: BookResource;
  chapters: BookChapter[];
  resources: BookResource[];
}

export type BookFormat = 'epub' | 'pdf' | 'fb2' | 'fb2zip' | 'mobi' | 'azw3' | 'txt' | 'html' | 'docx' | 'cbz';
