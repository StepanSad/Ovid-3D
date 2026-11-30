import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { TocItem } from '../../src/db';
import { I18nProvider } from '../../src/i18n';
import { buildSearchIndex } from '../../src/components/shelf3d/bookSearch';
import type { RenderBookPage } from '../../src/components/shelf3d/useBookPages';
import {
  annotationMarks,
  layoutMarginNotes,
  makeTextAnnotation,
  type Annotation,
  type InkAnnotation,
  type TextAnnotation,
} from '../../src/components/shelf3d/annotations';
import { chapterLabelAt, groupByChapter, notesMarkdown, oneLine, sortAnnotations } from '../../src/components/shelf3d/notesList';
import { NoteCard, NotesPanel } from '../../src/components/shelf3d/NotesTools';

const toc: TocItem[] = [
  { id: 'a', label: 'Розділ 1', href: '', spineIndex: 0, pageNumber: 3 },
  { id: 'b', label: 'Розділ 2', href: '', spineIndex: 1, pageNumber: 10 },
];

const text = (id: string, kind: TextAnnotation['kind'], page: number, start: number, extra: Partial<TextAnnotation> = {}): TextAnnotation => ({
  id,
  bookUuid: 'book',
  kind,
  color: '#2e7d4f',
  page,
  start,
  end: start + 5,
  quote: `цитата ${id}`,
  createdAt: start,
  ...extra,
});
const ink = (id: string, page: number): InkAnnotation => ({
  id,
  bookUuid: 'book',
  kind: 'ink',
  color: '#2a5db0',
  width: 3,
  page,
  points: [0, 0, 1, 1],
  anchor: '',
  createdAt: 1,
});

describe('notes list', () => {
  const list: Annotation[] = [
    text('late', 'strike', 12, 900),
    ink('drawing', 4),
    text('first', 'highlight', 0, 10),
    text('thought', 'note', 4, 300, { note: 'Важливо!\nПеречитати' }),
    text('line', 'underline', 4, 200),
  ];

  it('goes in book order — page, then place in the text, pen strokes after the text of their page', () => {
    expect(sortAnnotations(list).map((a) => a.id)).toEqual(['first', 'line', 'thought', 'drawing', 'late']);
  });

  it('knows the chapter of a page and groups the marks by chapter', () => {
    expect(chapterLabelAt(toc, 0)).toBeNull();
    expect(chapterLabelAt(toc, 2)).toBe('Розділ 1');
    expect(chapterLabelAt(toc, 9)).toBe('Розділ 2');
    const groups = groupByChapter(list, toc);
    expect(groups.map((g) => [g.label, g.items.map((a) => a.id)])).toEqual([
      [null, ['first']],
      ['Розділ 1', ['line', 'thought', 'drawing']],
      ['Розділ 2', ['late']],
    ]);
  });

  it('exports everything to Markdown: chapters, pages, kinds, quotes and the notes themselves', () => {
    const md = notesMarkdown('Учень убивці', 'Робін Гобб', groupByChapter(list, toc), (a) => (a.kind === 'ink' ? '' : `Текст ${a.id}`), {
      page: (n) => `стор. ${n}`,
      kinds: { highlight: 'Маркер', underline: 'Підкреслення', strike: 'Закреслення', note: 'Нотатка' },
      ink: 'Малюнок ручкою',
      beforeChapters: 'До першого розділу',
    });
    expect(md).toBe(
      [
        '# Учень убивці',
        '',
        '_Робін Гобб_',
        '',
        '## До першого розділу',
        '',
        '- стор. 1 · Маркер — «Текст first»',
        '',
        '## Розділ 1',
        '',
        '- стор. 5 · Підкреслення — «Текст line»',
        '- стор. 5 · Нотатка — «Текст thought»',
        '  > Важливо!',
        '  > Перечитати',
        '- стор. 5 · Малюнок ручкою',
        '',
        '## Розділ 2',
        '',
        '- стор. 13 · Закреслення — «Текст late»',
        '',
      ].join('\n')
    );
    expect(oneLine('один\nдва   три', 8)).toBe('один дв…');
  });
});

describe('margin notes', () => {
  it('stand by their line, below the previous one when they would overlap, and drop what does not fit', () => {
    const placed = layoutMarginNotes(
      [
        { id: 'b', top: 140, height: 32 },
        { id: 'a', top: 100, height: 48 },
        { id: 'c', top: 600, height: 64 },
        { id: 'd', top: 1300, height: 80 },
      ],
      8,
      1330
    );
    // a — на своєму рядку; b — під a (100 + 48 + 8); c — на своєму; d не влазить до низу поля
    expect(placed).toEqual([
      { id: 'a', y: 100 },
      { id: 'b', y: 156 },
      { id: 'c', y: 600 },
    ]);
  });

  it('carry their id and text to the page drawing', () => {
    const pages: RenderBookPage[] = [{ items: [{ type: 'text', lines: ['Фітц сидів біля вогню.'], endsParagraph: true }] }];
    const index = buildSearchIndex(pages);
    const note = { ...makeTextAnnotation(index, 'book', 'note', '#2e7d4f', 5, 10, 1), note: 'Хто такий?' };
    expect(annotationMarks(index, [note]).get(0)).toEqual([
      { area: 'body', block: 0, line: 0, from: 5, to: 10, kind: 'note', color: '#2e7d4f', id: note.id, note: 'Хто такий?' },
    ]);
  });
});

describe('note card', () => {
  beforeEach(() => localStorage.setItem('ovid_locale', 'uk'));
  afterEach(() => cleanup());

  const renderCard = (props: Partial<React.ComponentProps<typeof NoteCard>> = {}) => {
    const handlers = { onSave: vi.fn(), onDelete: vi.fn(), onClose: vi.fn() };
    render(
      <I18nProvider>
        <NoteCard quote="біля вогню" initial="" isNew color="#2e7d4f" {...handlers} {...props} />
      </I18nProvider>
    );
    return handlers;
  };

  it('saves a new note on Enter and keeps the keys away from the book', () => {
    const { onSave } = renderCard();
    expect(screen.getByRole('dialog', { name: 'Нова нотатка' })).toHaveTextContent('біля вогню');
    const area = screen.getByRole('textbox');
    expect(area).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Зберегти' })).toBeDisabled();
    const onWindowKey = vi.fn();
    window.addEventListener('keydown', onWindowKey);
    fireEvent.change(area, { target: { value: '  Хто такий Чівелрі?  ' } });
    fireEvent.keyDown(area, { key: 'h', code: 'KeyH' });
    fireEvent.keyDown(area, { key: 'Enter' });
    window.removeEventListener('keydown', onWindowKey);
    expect(onWindowKey).not.toHaveBeenCalled();
    expect(onSave).toHaveBeenCalledWith('Хто такий Чівелрі?');
  });

  it('edits and deletes an existing note; emptied and saved — deleted', () => {
    const { onSave, onDelete } = renderCard({ isNew: false, initial: 'Стара думка' });
    expect(screen.getByRole('dialog', { name: 'Нотатка' })).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveValue('Стара думка');
    fireEvent.click(screen.getByRole('button', { name: 'Видалити' }));
    expect(onDelete).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: ' ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти' }));
    expect(onDelete).toHaveBeenCalledTimes(2);
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe('notes drawer', () => {
  beforeEach(() => localStorage.setItem('ovid_locale', 'uk'));
  afterEach(() => cleanup());

  const list: Annotation[] = [
    text('mark', 'highlight', 2, 50),
    text('thought', 'note', 11, 600, { note: 'Перечитати' }),
    ink('drawing', 11),
  ];

  const renderPanel = (annotations: Annotation[] = list) => {
    const handlers = { onJump: vi.fn(), onExport: vi.fn(), onClose: vi.fn() };
    render(
      <I18nProvider>
        <NotesPanel annotations={annotations} toc={toc} quoteOf={(a) => (a.kind === 'ink' ? '' : `Текст ${a.id}`)} {...handlers} />
      </I18nProvider>
    );
    return handlers;
  };

  it('lists the marks by chapter with page numbers and the notes themselves', () => {
    renderPanel();
    const dialog = screen.getByRole('dialog', { name: 'Нотатки в книжці' });
    expect(dialog).toHaveTextContent('Розділ 1');
    expect(dialog).toHaveTextContent('Розділ 2');
    const thought = dialog.querySelector('[data-note="thought"]') as HTMLElement;
    expect(thought).toHaveTextContent('Текст thought');
    expect(thought).toHaveTextContent('Перечитати');
    expect(thought).toHaveTextContent('12');
    expect(dialog.querySelector('[data-note="drawing"]')).toHaveTextContent('Малюнок ручкою');
  });

  it('filters by kind, jumps to a mark and exports', () => {
    const { onJump, onExport } = renderPanel();
    const filters = screen.getByRole('radiogroup');
    // лише ті види, що є: усе, маркер, нотатки, ручка
    expect(within(filters).getAllByRole('radio').map((r) => r.textContent)).toEqual(['Усе 3', 'Маркер 1', 'Нотатки 1', 'Ручка 1']);
    fireEvent.click(within(filters).getByRole('radio', { name: /Нотатки/ }));
    expect(screen.queryByText('Текст mark')).toBeNull();
    fireEvent.click(screen.getByText('Текст thought'));
    expect(onJump).toHaveBeenCalledWith(list[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Експорт' }));
    expect(onExport).toHaveBeenCalledTimes(1);
  });

  it('explains how to start when the book has no marks yet', () => {
    renderPanel([]);
    expect(screen.getByRole('dialog')).toHaveTextContent('Увімкніть нотатки: Ctrl+E');
    expect(screen.queryByRole('button', { name: 'Експорт' })).toBeNull();
  });
});
