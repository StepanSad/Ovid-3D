// Інструменти читання: док унизу (як на полиці, але свій набір — поки «⋮» з пошуком) і панель пошуку в книжці.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import type { RenderBookPage } from './useBookPages';
import { MAX_HITS, buildSearchIndex, hitHighlights, searchBook, type PageHighlight } from './bookSearch';

/** Скільки рядків результатів показувати в списку (Enter однаково ходить по всіх збігах) */
const LIST_LIMIT = 300;

/** Через скільки док читання ховається сам */
export const READING_DOCK_AUTOHIDE_MS = 10000;

interface ReadingDockProps {
  onSearch: () => void;
  /** Сховано (сам через 10 с чи стрілкою ↓); показують стрілка ↑ або клавіші інструмента (Ctrl+F) */
  hidden: boolean;
  /** Док тримають — миша над ним чи відкрите меню: поки так, він сам не ховається. Стабільна функція (сеттер). */
  onHoldChange: (held: boolean) => void;
}

/** Док під книжкою: на місці доку полиці, з інструментами читання */
export function ReadingDock({ onSearch, hidden, onHoldChange }: ReadingDockProps) {
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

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
          title={`${t.reader.tools} · ${t.reader.toolsKeys}`}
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
              <kbd>Ctrl+F</kbd>
            </button>
          </div>
        )}
      </div>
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
}: BookSearchPanelProps) {
  const { t } = useI18n();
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
    <div ref={panelRef} className="reading-search" role="dialog" aria-label={t.reader.searchInBook} onKeyDown={onKeyDown}>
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
