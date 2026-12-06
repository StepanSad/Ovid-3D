// Спільний аркуш для «Клавіш і жестів» і «Що нового»: перелік ліворуч (вибір мишею чи ↑/↓), сцена обраного праворуч.
// Оверлей і бланк — як у «Про програму» (BookShelf.css, AboutDialog.css).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import { useBackdropClose } from '../useBackdropClose';
import { ALL_ACTIONS, bindingParts, useControls, type ActionId } from '../../controls/controls';
import { ShortcutDemo, type DemoId, type DemoTexts } from './ShortcutDemos';
import { KeyText } from './keyText';
import '../AboutDialog.css';
import './Shortcuts.css';

export interface ShowcaseItem {
  id: string;
  /** Ліва колонка рядка: клавіші, позначка «нове» тощо */
  lead: React.ReactNode;
  title: string;
  /** Опис; «[Ctrl+E]», «[⋮]» у ньому показуються клавішами (KeyText) */
  desc: string;
  demo: DemoId;
}

export interface ShowcaseGroup {
  id: string;
  label: string;
  items: ShowcaseItem[];
}

/** Підписи для сцен мовою інтерфейсу */
export function useDemoTexts(): DemoTexts {
  const { t } = useI18n();
  const controls = useControls();
  return useMemo(() => {
    const s = t.shortcuts;
    const r = t.reader;
    // перша клавіша кожної дії — частинами для «ковпачків»: ['Ctrl', 'E']; без клавіші — порожньо
    const keys = Object.fromEntries(
      ALL_ACTIONS.map((id) => [id, controls.bindings[id][0] ? bindingParts(controls.bindings[id][0], s.keySpace) : []])
    ) as Record<ActionId, string[]>;
    return {
      keys,
      lookToggle: controls.lookMode === 'toggle',
      lookWheel: controls.lookWheel,
      lookRotate: controls.lookRotate,
      tocLabel: r.tocBookmark,
      backLabel: r.backBookmark,
      sampleSearch: s.sampleSearch,
      sampleLabel: s.sampleLabel,
      sampleTitle: s.sampleTitle,
      sampleNote: s.sampleNote,
      timeLeft: [r.timeLeftChapter(r.timeMinutes(12)), r.timeLeftChapter(r.timeMinutes(11))],
      parcelTo: t.parcel.box.to,
      parcelName: s.sampleFriend,
      updateLabel: t.updates.promptUpdate,
      laterLabel: t.updates.promptLater,
      restartLabel: t.errorScreen.restart,
      saveCopyLabel: t.backup.save,
      mouse: { wheel: s.mouseWheel, wheelClick: s.mouseWheelClick, drag: s.mouseDrag, hold: s.mouseHold, click: s.mouseClick },
    };
  }, [t, controls]);
}

interface ShowcaseSheetProps {
  titleId: string;
  formNo: string;
  formKind: string;
  /** Рядок під заголовком аркуша (у «Що нового» — жарт) */
  note?: string;
  hint: string;
  closeLabel: string;
  groups: ShowcaseGroup[];
  texts: DemoTexts;
  /** Стабільна функція (useCallback): від неї залежить слухач Esc */
  onClose: () => void;
  /** Клавіші, що теж закривають аркуш (F1 для довідки) */
  closeKeys?: string[];
}

export function ShowcaseSheet({ titleId, formNo, formKind, note, hint, closeLabel, groups, texts, onClose, closeKeys }: ShowcaseSheetProps) {
  const all = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const [selected, setSelected] = useState(() => all[0]?.id);
  const docRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const backdrop = useBackdropClose(onClose);

  useEffect(() => {
    docRef.current?.focus();
    // Esc закриває лише цей аркуш: перехоплюємо раніше за обробники полиці й читання
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-id="${selected}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);

  const move = (delta: number) => {
    const i = all.findIndex((it) => it.id === selected);
    setSelected(all[(i + delta + all.length) % all.length].id);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // Аркуш можна відкрити й під час читання: клавіші тут не гортають книжку позаду й не ховають док
    if (e.key !== 'Escape') e.stopPropagation();
    if (closeKeys?.includes(e.key)) {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      move(e.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (e.key !== 'Tab') return;
    // Tab не виходить за межі аркуша
    const nodes = docRef.current?.querySelectorAll<HTMLElement>('button:not([disabled])');
    if (!nodes || nodes.length === 0) return;
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === docRef.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const current = all.find((it) => it.id === selected) ?? all[0];

  return (
    <div className="upload-modal-overlay about-overlay" {...backdrop}>
      <div
        ref={docRef}
        className="uf-doc shortcuts-doc"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className={note ? 'uf-form-no shortcuts-form-no--noted' : 'uf-form-no'} id={titleId}>
          {formNo} <small>· {formKind}</small>
        </div>
        {note && <div className="shortcuts-note">{note}</div>}

        <div className="shortcuts-body">
          <div className="shortcuts-list" ref={listRef} role="listbox" aria-label={formNo}>
            {groups.map((group) => (
              <div key={group.id} className="shortcuts-group">
                <div className="uf-print">{group.label}</div>
                {group.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    data-id={item.id}
                    aria-selected={selected === item.id}
                    className="shortcuts-row"
                    onClick={() => setSelected(item.id)}
                  >
                    <span className="shortcuts-caps">{item.lead}</span>
                    <span className="shortcuts-label">{item.title}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>

          {current && (
            <div className="shortcuts-show">
              <ShortcutDemo id={current.demo} texts={texts} />
              <div className="shortcuts-caption" aria-live="polite">
                <div className="shortcuts-caption-title">{current.title}</div>
                <div className="shortcuts-caption-desc">
                  <KeyText text={current.desc} />
                </div>
              </div>
              <div className="shortcuts-hint">{hint}</div>
            </div>
          )}
        </div>

        <div className="uf-actions">
          <button type="button" className="uf-btn-primary" onClick={onClose}>
            {closeLabel}
          </button>
        </div>
        <div className="uf-hole" />
      </div>
    </div>
  );
}
