// Інструменти читання: док унизу (як на полиці, але свій набір — поки «⋮» з пошуком) і панель пошуку в книжці.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import type { RenderBookPage } from './useBookPages';
import { MAX_HITS, buildSearchIndex, hitHighlights, searchBook, type PageHighlight } from './bookSearch';
import { splitDuration } from './readingTime';
import { OWN_SPEED_SAMPLES, type ReadingTimeLeft } from './useReadingTime';
import { toolPalette, type AnnotationTool, type ColorTool } from './annotations';
import { useClosingRoot } from './usePresence';
import { actionLabel, useControls, type ActionId } from '../../controls/controls';

/** Інструменти нотаток у доку: порядок і дії керування, чиї клавіші їх вмикають (обробник клавіш — у BookShelf3D) */
const NOTE_TOOLS: { id: AnnotationTool; action: ActionId }[] = [
  { id: 'highlight', action: 'toolHighlight' },
  { id: 'underline', action: 'toolUnderline' },
  { id: 'strike', action: 'toolStrike' },
  { id: 'note', action: 'toolNote' },
  { id: 'pen', action: 'toolPen' },
  { id: 'eraser', action: 'toolEraser' },
];

/** Значок інструмента; кольорова частина показує поточний колір */
export function ToolIcon({ id, color, size = 20 }: { id: AnnotationTool; color?: string; size?: number }) {
  const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      {id === 'note' && (
        <>
          <path d="M5 3.6h9.6L19 8v12.4H5z" {...line} />
          <path d="M14.4 3.8V8.2H19" {...line} />
          <path d="M8.2 12.4h7.6M8.2 16h5.4" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" />
        </>
      )}
      {id === 'highlight' && (
        <>
          <rect x="3" y="18.6" width="18" height="3.2" rx="1.2" fill={color} />
          <path d="M14.6 3.4l4.9 4.9-7.6 7.6H7v-4.9z" {...line} />
          <path d="M11.9 6.1l4.9 4.9" {...line} />
        </>
      )}
      {id === 'underline' && (
        <>
          <path d="M7.5 3.8v6.4a4.5 4.5 0 0 0 9 0V3.8" {...line} />
          <rect x="5" y="18.6" width="14" height="2.6" rx="1.1" fill={color} />
        </>
      )}
      {id === 'strike' && (
        <>
          <path d="M16.3 6.6c-.9-1.4-2.4-2.1-4.3-2.1-2.5 0-4.2 1.3-4.2 3.1 0 1.2.7 2 1.9 2.6M8 16.8c.8 1.5 2.4 2.4 4.5 2.4 2.6 0 4.3-1.4 4.3-3.3 0-.9-.3-1.6-.9-2.1" {...line} />
          <rect x="4" y="11" width="16" height="2.4" rx="1.1" fill={color} />
        </>
      )}
      {id === 'pen' && (
        <>
          <path d="M4.5 19.5l1.1-4.4 9.9-9.9a2 2 0 0 1 2.8 0l1 1a2 2 0 0 1 0 2.8l-9.9 9.9z" {...line} />
          <path d="M13.8 6.9l3.3 3.3" {...line} />
          <circle cx="5.3" cy="18.7" r="1.6" fill={color} />
        </>
      )}
      {id === 'eraser' && (
        <>
          <path d="M9.5 20h10M5 15.2l8.1-8.1a2 2 0 0 1 2.8 0l3 3a2 2 0 0 1 0 2.8L13 18.8a4 4 0 0 1-2.8 1.2H9.5a2 2 0 0 1-1.4-.6L5 16.6a1 1 0 0 1 0-1.4z" {...line} />
          <path d="M9.2 11l5.8 5.8" {...line} />
        </>
      )}
    </svg>
  );
}

/** Скільки рядків результатів показувати в списку (Enter однаково ходить по всіх збігах) */
const LIST_LIMIT = 300;

/** Через скільки док читання ховається сам */
export const READING_DOCK_AUTOHIDE_MS = 10000;

interface ReadingDockProps {
  onSearch: () => void;
  /** Шухляда «Нотатки в книжці» */
  onNotes?: () => void;
  /** На поточному розвороті вже є закладка (пункт меню тоді прибирає її) */
  bookmarked: boolean;
  onBookmark: () => void;
  /** Сховано (сам через 10 с чи стрілкою ↓); показують стрілка ↑ або клавіші інструмента (Ctrl+F) */
  hidden: boolean;
  /** Док тримають — миша над ним чи відкрите меню: поки так, він сам не ховається. Стабільна функція (сеттер). */
  onHoldChange: (held: boolean) => void;
  /** Скільки лишилося до кінця розділу (null — у книжці немає тексту) */
  timeLeft?: ReadingTimeLeft | null;
  /** Інструмент нотаток, що зараз увімкнений, кольори інструментів і як їх змінити */
  tool?: AnnotationTool | null;
  toolColors?: Record<ColorTool, string>;
  onTool?: (tool: AnnotationTool | null) => void;
  onToolColor?: (tool: ColorTool, color: string) => void;
  /** Відкрити налаштування керування (клавіші, огляд книжки) */
  onSettings?: () => void;
}

/** Док під книжкою: на місці доку полиці, з інструментами читання */
export function ReadingDock({
  onSearch,
  onNotes,
  bookmarked,
  onBookmark,
  hidden,
  onHoldChange,
  timeLeft,
  tool = null,
  toolColors,
  onTool,
  onToolColor,
  onSettings,
}: ReadingDockProps) {
  const { t } = useI18n();
  // Клавіші в підказках — ті, що в налаштуваннях керування
  const controls = useControls();
  const keyOf = (id: ActionId) => actionLabel(controls, id, t.shortcuts.keySpace);
  const dockKeys = t.reader.toolsKeys(keyOf('dockShow'), keyOf('dockHide'));
  const [menuOpen, setMenuOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // «≈ 12 хв до кінця розділу»; у підказці — до кінця книжки і власна швидкість (коли вже виміряна)
  const timeText = useMemo(() => {
    if (!timeLeft) return null;
    const r = t.reader;
    const fmt = (minutes: number) => {
      const d = splitDuration(minutes);
      if (d.kind === 'less') return r.timeLess;
      return d.kind === 'minutes' ? r.timeMinutes(d.m) : r.timeHours(d.h, d.m);
    };
    const chapter = fmt(timeLeft.chapterMinutes);
    return {
      label: timeLeft.isBookEnd ? r.timeLeftBook(chapter) : r.timeLeftChapter(chapter),
      title: r.timeLeftTitle(fmt(timeLeft.bookMinutes), timeLeft.samples >= OWN_SPEED_SAMPLES ? Math.round(timeLeft.wpm) : null),
    };
  }, [timeLeft, t]);

  useEffect(() => {
    onHoldChange(hovered || menuOpen);
  }, [hovered, menuOpen, onHoldChange]);

  // Сховали стрілкою під мишею: «наведення» скидаємо, бо mouseleave тепер може й не прийти
  useEffect(() => {
    if (!hidden) return;
    setMenuOpen(false);
    setHovered(false);
  }, [hidden]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [menuOpen]);

  return (
    <div
      ref={rootRef}
      className={hidden ? 'shelf-actions shelf-actions--floating reading-dock reading-dock--hidden' : 'shelf-actions shelf-actions--floating reading-dock'}
      aria-hidden={hidden || undefined}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div className="shelf-menu-wrapper">
        <button
          type="button"
          className="shelf-help-btn reading-dock-more"
          title={dockKeys ? `${t.reader.tools} · ${dockKeys}` : t.reader.tools}
          aria-label={t.reader.tools}
          tabIndex={hidden ? -1 : undefined}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((o) => !o)}
        >
          ⋮
        </button>
        {menuOpen && (
          <div className="shelf-help-dropdown dock-menu" role="menu">
            <button
              type="button"
              role="menuitem"
              className="shelf-help-item shelf-help-item-btn reading-dock-item"
              onClick={() => {
                setMenuOpen(false);
                onSearch();
              }}
            >
              <span>{t.reader.searchInBook}</span>
              {keyOf('search') && <kbd>{keyOf('search')}</kbd>}
            </button>
            <button
              type="button"
              role="menuitem"
              className="shelf-help-item shelf-help-item-btn reading-dock-item"
              onClick={() => {
                setMenuOpen(false);
                onBookmark();
              }}
            >
              <span>{bookmarked ? t.reader.bookmarkRemove : t.reader.bookmarkAdd}</span>
              {keyOf('bookmark') && <kbd>{keyOf('bookmark')}</kbd>}
            </button>
            {onNotes && (
              <button
                type="button"
                role="menuitem"
                className="shelf-help-item shelf-help-item-btn reading-dock-item"
                onClick={() => {
                  setMenuOpen(false);
                  onNotes();
                }}
              >
                <span>{t.reader.notesList}</span>
                {keyOf('notesList') && <kbd>{keyOf('notesList')}</kbd>}
              </button>
            )}
            {onSettings && (
              <button
                type="button"
                role="menuitem"
                className="shelf-help-item shelf-help-item-btn reading-dock-item"
                onClick={() => {
                  setMenuOpen(false);
                  onSettings();
                }}
              >
                <span>{t.controls.readingMenuItem}</span>
              </button>
            )}
          </div>
        )}
      </div>
      {onTool && (
        <div className="reading-tools" role="toolbar" aria-label={t.reader.notesTools}>
          {NOTE_TOOLS.map(({ id, action }) => {
            const active = tool === id;
            const key = keyOf(action);
            const keyText = key ? (tool ? key : t.reader.toolKeyAfter(keyOf('notes'), key)) : '';
            return (
              <button
                key={id}
                type="button"
                className={active ? 'reading-tool active' : 'reading-tool'}
                aria-pressed={active}
                aria-label={t.reader.toolNames[id]}
                title={`${t.reader.toolNames[id]}${keyText ? ` · ${keyText}` : ''}${
                  active ? ` · ${t.reader.toolOff(keyOf('notes'), keyOf('undoNote'))}` : ''
                }`}
                tabIndex={hidden ? -1 : undefined}
                onClick={() => onTool(active ? null : id)}
              >
                <ToolIcon id={id} color={id === 'eraser' ? undefined : toolColors?.[id]} />
              </button>
            );
          })}
          {tool && tool !== 'eraser' && toolColors && onToolColor && (
            <div className="reading-swatches" role="radiogroup" aria-label={t.reader.toolColor}>
              {toolPalette(tool).map((color) => (
                <button
                  key={color}
                  type="button"
                  role="radio"
                  aria-checked={toolColors[tool] === color}
                  aria-label={color}
                  className={toolColors[tool] === color ? 'reading-swatch active' : 'reading-swatch'}
                  style={{ background: color }}
                  tabIndex={hidden ? -1 : undefined}
                  onClick={() => onToolColor(tool, color)}
                />
              ))}
            </div>
          )}
        </div>
      )}
      {timeText && (
        <span className="closet-dock-hint reading-dock-time" title={timeText.title}>
          {timeText.label}
        </span>
      )}
    </div>
  );
}

interface BookSearchPanelProps {
  pages: RenderBookPage[];
  query: string;
  onQueryChange: (query: string) => void;
  /** Перейти на сторінку збігу (індекс від 0) */
  onJump: (pageIndex: number) => void;
  /** Підсвітка збігів по сторінках; null — нічого не підсвічувати. Має бути стабільною функцією (сеттер стану). */
  onHighlights: (marks: Map<number, PageHighlight[]> | null) => void;
  onClose: () => void;
  /** Змінюється на кожне Ctrl+F: поле знову в фокусі, запит виділено */
  focusToken: number;
  /** Сама панель — за нею стіл відсуває книжку, щоб панель її не закривала */
  panelRef?: React.Ref<HTMLDivElement>;
  /** Панель уже закрили — вона плавно зникає (usePresence) */
  closing?: boolean;
}

/** Панель пошуку: аркуш у лінійку під кнопкою «‹», як колись зміст */
export function BookSearchPanel({
  pages,
  query,
  onQueryChange,
  onJump,
  onHighlights,
  onClose,
  focusToken,
  panelRef,
  closing = false,
}: BookSearchPanelProps) {
  const { t } = useI18n();
  const rootRef = useClosingRoot(closing, panelRef);
  const index = useMemo(() => buildSearchIndex(pages), [pages]);

  const [debounced, setDebounced] = useState(query);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(query), 160);
    return () => clearTimeout(id);
  }, [query]);

  const hits = useMemo(() => searchBook(index, debounced), [index, debounced]);
  const [current, setCurrent] = useState<number | null>(null);
  useEffect(() => setCurrent(null), [hits]);

  useEffect(() => {
    onHighlights(hits.length > 0 ? hitHighlights(index, hits, current) : null);
  }, [index, hits, current, onHighlights]);

  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, [focusToken]);

  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (current == null) return;
    listRef.current?.querySelector<HTMLElement>(`[data-hit="${current}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [current]);

  const select = (i: number) => {
    if (hits.length === 0) return;
    const k = ((i % hits.length) + hits.length) % hits.length;
    setCurrent(k);
    onJump(hits[k].page);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    // Набране тут не гортає книжку (стрілки, пробіл) і не відкриває зміст («t»)
    e.stopPropagation();
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyF') {
      e.preventDefault();
      inputRef.current?.select();
      return;
    }
    if (e.key === 'Enter' && e.target === inputRef.current) {
      e.preventDefault();
      if (current == null) select(e.shiftKey ? hits.length - 1 : 0);
      else select(current + (e.shiftKey ? -1 : 1));
    }
  };

  const capped = hits.length >= MAX_HITS ? '+' : '';
  let status = '';
  if (debounced.trim().length >= 2) {
    if (hits.length === 0) status = t.reader.searchNoResults;
    else if (current != null) status = t.reader.searchPosition(current + 1, hits.length) + capped;
    else status = t.reader.searchCount(hits.length) + capped;
  }

  return (
    <div
      ref={rootRef}
      className={closing ? 'reading-search closing' : 'reading-search'}
      role="dialog"
      aria-label={t.reader.searchInBook}
      aria-hidden={closing || undefined}
      onKeyDown={onKeyDown}
    >
      <div className="reading-search-header">
        <span className="reading-search-title">{t.reader.searchTitle}</span>
        <button type="button" className="reading-search-close" onClick={onClose} aria-label={t.common.close} title={t.common.close}>
          ×
        </button>
      </div>
      <input
        ref={inputRef}
        className="reading-search-input"
        type="text"
        value={query}
        placeholder={t.reader.searchPlaceholder}
        title={t.reader.searchHint}
        spellCheck={false}
        onChange={(e) => onQueryChange(e.target.value)}
      />
      {status && <div className="reading-search-status">{status}</div>}
      {hits.length > 0 && (
        <div className="reading-search-list" ref={listRef}>
          {hits.slice(0, LIST_LIMIT).map((h, i) => (
            <button
              type="button"
              key={h.start}
              data-hit={i}
              className={i === current ? 'reading-search-item current' : 'reading-search-item'}
              onClick={() => select(i)}
            >
              <span className="reading-search-snippet">
                {h.snippet.before}
                <mark>{h.snippet.match}</mark>
                {h.snippet.after}
              </span>
              <span className="reading-search-page">{h.page + 1}</span>
            </button>
          ))}
          {hits.length > LIST_LIMIT && <div className="reading-search-more">{t.reader.searchMore(hits.length - LIST_LIMIT)}</div>}
        </div>
      )}
    </div>
  );
}
