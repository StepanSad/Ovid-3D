// Нотатки читача поза сторінкою: картка нотатки на полях (написати, прочитати, змінити, видалити) і шухляда
// «Нотатки в книжці» — усі позначки книжки за розділами, з переходом до місця й експортом у файл.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import type { TocItem } from '../../db';
import type { Annotation } from './annotations';
import { groupByChapter, oneLine, type NotesFilter } from './notesList';
import { ToolIcon } from './ReadingTools';
import { actionLabel, useControls } from '../../controls/controls';
import { useClosingRoot } from './usePresence';

type CSSVars = React.CSSProperties & Record<`--${string}`, string>;

interface NoteCardProps {
  /** Текст книжки, до якого нотатка */
  quote: string;
  /** Що вже написано (порожньо — нова нотатка) */
  initial: string;
  isNew: boolean;
  color: string;
  onSave: (text: string) => void;
  /** Видалити нотатку (лише в наявної) */
  onDelete?: () => void;
  onClose: () => void;
  /** Картку вже закрили — вона плавно зникає (usePresence) */
  closing?: boolean;
}

/** Картка нотатки над доком: цитата, поле для тексту, «Зберегти» / «Видалити». Enter — зберегти. */
export function NoteCard({ quote, initial, isNew, color, onSave, onDelete, onClose, closing = false }: NoteCardProps) {
  const { t } = useI18n();
  const rootRef = useClosingRoot<HTMLDivElement>(closing);
  const [text, setText] = useState(initial);
  const areaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setText(initial);
    const el = areaRef.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(initial.length, initial.length);
  }, [initial]);

  const save = () => {
    const value = text.trim();
    if (value) onSave(value);
    else if (!isNew && onDelete) onDelete();
    else onClose();
  };

  return (
    <div
      ref={rootRef}
      className={closing ? 'note-card closing' : 'note-card'}
      role="dialog"
      aria-label={isNew ? t.reader.noteNewTitle : t.reader.noteTitle}
      aria-hidden={closing || undefined}
      style={{ '--note-color': color } as CSSVars}
      // набране тут не гортає книжку й не вмикає інструменти
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          save();
        }
      }}
    >
      <div className="reading-search-header">
        <span className="reading-search-title">{isNew ? t.reader.noteNewTitle : t.reader.noteTitle}</span>
        <button type="button" className="reading-search-close" onClick={onClose} aria-label={t.common.close} title={t.common.close}>
          ×
        </button>
      </div>
      <blockquote className="note-card-quote">{oneLine(quote, 240)}</blockquote>
      <textarea
        ref={areaRef}
        className="note-card-text"
        value={text}
        rows={4}
        placeholder={t.reader.notePlaceholder}
        spellCheck
        onChange={(e) => setText(e.target.value)}
      />
      <div className="note-card-actions">
        <button type="button" className="note-card-btn note-card-btn--primary" disabled={isNew && !text.trim()} onClick={save}>
          {t.reader.noteSave}
        </button>
        {!isNew && onDelete && (
          <button type="button" className="note-card-btn" onClick={onDelete}>
            {t.reader.noteDelete}
          </button>
        )}
        <span className="note-card-hint">{t.reader.noteHint}</span>
      </div>
    </div>
  );
}

const FILTERS: NotesFilter[] = ['all', 'highlight', 'underline', 'strike', 'note', 'ink'];

interface NotesPanelProps {
  annotations: Annotation[];
  toc?: TocItem[];
  /** Цитата позначки так, як вона в книжці */
  quoteOf: (a: Annotation) => string;
  /** Перейти до позначки (нотатку — ще й відкрити) */
  onJump: (a: Annotation) => void;
  onExport: () => void;
  onClose: () => void;
  panelRef?: React.Ref<HTMLDivElement>;
  /** Шухляду вже закрили — вона плавно зникає (usePresence) */
  closing?: boolean;
}

/** Шухляда «Нотатки в книжці»: усі позначки за розділами, фільтр за видом, перехід до місця, експорт */
export function NotesPanel({ annotations, toc, quoteOf, onJump, onExport, onClose, panelRef, closing = false }: NotesPanelProps) {
  const { t } = useI18n();
  const controls = useControls();
  const rootRef = useClosingRoot(closing, panelRef);
  const [filter, setFilter] = useState<NotesFilter>('all');

  const counts = useMemo(() => {
    const c: Record<NotesFilter, number> = { all: annotations.length, highlight: 0, underline: 0, strike: 0, note: 0, ink: 0 };
    for (const a of annotations) c[a.kind]++;
    return c;
  }, [annotations]);

  // видів, яких уже немає, у фільтрі не лишаємо
  useEffect(() => {
    if (filter !== 'all' && counts[filter] === 0) setFilter('all');
  }, [filter, counts]);

  const groups = useMemo(
    () => groupByChapter(filter === 'all' ? annotations : annotations.filter((a) => a.kind === filter), toc),
    [annotations, filter, toc]
  );

  return (
    <div
      ref={rootRef}
      className={closing ? 'reading-search reading-notes closing' : 'reading-search reading-notes'}
      role="dialog"
      aria-label={t.reader.notesList}
      aria-hidden={closing || undefined}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="reading-search-header">
        <span className="reading-search-title">
          {t.reader.notesTitle}
          {annotations.length > 0 && <span className="notes-count">{annotations.length}</span>}
        </span>
        <span className="notes-header-actions">
          {annotations.length > 0 && (
            <button type="button" className="notes-export" onClick={onExport} title={t.reader.notesExportTitle}>
              {t.reader.notesExport}
            </button>
          )}
          <button type="button" className="reading-search-close" onClick={onClose} aria-label={t.common.close} title={t.common.close}>
            ×
          </button>
        </span>
      </div>

      {annotations.length === 0 ? (
        <div className="reading-search-status">{t.reader.notesEmpty(actionLabel(controls, 'notes', t.shortcuts.keySpace))}</div>
      ) : (
        <>
          <div className="notes-filters" role="radiogroup" aria-label={t.reader.notesTitle}>
            {FILTERS.filter((f) => f === 'all' || counts[f] > 0).map((f) => (
              <button
                key={f}
                type="button"
                role="radio"
                aria-checked={filter === f}
                className={filter === f ? 'notes-chip active' : 'notes-chip'}
                onClick={() => setFilter(f)}
              >
                {t.reader.notesFilters[f]} <b>{counts[f]}</b>
              </button>
            ))}
          </div>
          <div className="reading-search-list notes-list">
            {groups.map((g, gi) => (
              <React.Fragment key={`${gi}:${g.label ?? ''}`}>
                <div className="notes-chapter">{g.label ?? t.reader.notesBeforeChapters}</div>
                {g.items.map((a) => (
                  <button type="button" key={a.id} className="reading-search-item notes-item" data-note={a.id} onClick={() => onJump(a)}>
                    <span className="notes-icon" title={a.kind === 'ink' ? t.reader.notesInk : t.reader.notesKinds[a.kind]}>
                      <ToolIcon id={a.kind === 'ink' ? 'pen' : a.kind} color={a.color} size={16} />
                    </span>
                    <span className="notes-body">
                      <span className={a.kind === 'ink' ? 'notes-quote notes-quote--ink' : 'notes-quote'}>
                        {a.kind === 'ink' ? t.reader.notesInk : oneLine(quoteOf(a))}
                      </span>
                      {a.kind === 'note' && a.note && (
                        <span className="notes-text" style={{ color: a.color }}>
                          {a.note}
                        </span>
                      )}
                    </span>
                    <span className="reading-search-page">{a.page + 1}</span>
                  </button>
                ))}
              </React.Fragment>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
