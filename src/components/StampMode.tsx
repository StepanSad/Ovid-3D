// Режим марок посилки: альбом марок (лінований аркуш на місці накладної, закладки-розділи праворуч), картка з
// клавішами (праворуч унизу) і прозорий шар над кадром, що ловить мишу: клік — наліпити марку «з руки» на коробку
// чи взяти наліплену, коліщатко — обернути, правий клік — відкласти чи зняти, Esc — готово. Саму коробку, марку над
// гранню й підсвітку малює ParcelBox3D (через StampCursor і StampApi).
import React, { useEffect, useRef } from 'react';
import { useI18n } from '../i18n';
import { STAMP_SHEETS, stampCanvas, stampsOfSheet, type StampSheetId, type StampTexts } from './shelf3d/parcelStamps';
import type { StampCursor } from './shelf3d/ParcelBox3D';
import './ParcelSlip.css';
import './StampMode.css';

/** Марка-мініатюра (полотно, перемальоване під розмір і масштаб екрана) */
export function StampThumb({ id, texts, size, height = size }: { id: string; texts: StampTexts; size: number; height?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const g = c.getContext('2d');
    if (!g) return;
    const scale = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-scale')) || 1;
    const dpr = (window.devicePixelRatio || 1) * scale;
    const pw = Math.round(size * dpr);
    const ph = Math.round(height * dpr);
    c.width = pw;
    c.height = ph;
    const art = stampCanvas(id, texts);
    const k = Math.min(pw / art.width, ph / art.height);
    const w = art.width * k;
    const h = art.height * k;
    g.clearRect(0, 0, pw, ph);
    g.imageSmoothingQuality = 'high';
    g.drawImage(art, (pw - w) / 2, (ph - h) / 2, w, h);
  }, [id, texts, size, height]);
  return <canvas ref={ref} className="stamp-thumb" style={{ width: size, height }} aria-hidden="true" />;
}

interface StampAlbumProps {
  sheet: StampSheetId;
  onSheet: (sheet: StampSheetId) => void;
  /** Марка в руці (її картка підсвічена) */
  held: string | null;
  onPick: (id: string) => void;
  count: number;
  max: number;
  removing: boolean;
  onRemoving: (on: boolean) => void;
  onDone: () => void;
  texts: StampTexts;
  /** Вага посилки й скільки кілограмів уже оплачено (кожна марка «Моря» й «Саду» — 1 кг) */
  weight?: { need: number; paid: number };
  /** Куди посилка (марка з «Подорожей» на коробці); поки вона є, інші «Подорожі» не беруться */
  destination?: string | null;
  /** Хто доставляє (наліпка з «Доставки» на коробці); так само — одна */
  service?: string | null;
  /** Полиця міряє правий край альбому: коробка стає праворуч від нього */
  rootRef?: React.Ref<HTMLDivElement>;
}

export function StampAlbum({
  sheet,
  onSheet,
  held,
  onPick,
  count,
  max,
  removing,
  onRemoving,
  onDone,
  texts,
  weight,
  destination,
  service,
  rootRef,
}: StampAlbumProps) {
  const { t } = useI18n();
  const p = t.parcel;
  const s = p.stamps;
  const full = count >= max;
  return (
    <div ref={rootRef} className="parcel-slip stamp-album" role="dialog" aria-label={`${p.formNo} · ${s.kind}`} onKeyDown={(e) => e.stopPropagation()}>
      <div className="uf-form-no">
        {p.formNo} <small>· {s.kind}</small>
      </div>
      <div className="about-sub stamp-album-hint">{full ? s.full : s.pickHint}</div>
      {sheet === 'travel' && (
        <div className={destination ? 'stamp-album-weight' : 'stamp-album-weight due'} role="status">
          {destination ? t.parcel.where.chosen(s.names[destination] ?? destination) : t.parcel.where.pick}
        </div>
      )}
      {sheet === 'service' && (
        <div className={service ? 'stamp-album-weight' : 'stamp-album-weight due'} role="status">
          {service ? t.parcel.carrier.chosen(s.names[service] ?? service) : t.parcel.carrier.pick}
        </div>
      )}
      {sheet !== 'travel' && sheet !== 'service' && weight && weight.need > 0 && (
        <div className={weight.paid < weight.need ? 'stamp-album-weight due' : 'stamp-album-weight'} role="status">
          {t.parcel.weight.album(weight.need, weight.paid)}
        </div>
      )}
      <div className="uf-print">{s.sheets[sheet]}</div>
      <div className="stamp-album-grid" role="listbox" aria-label={s.sheets[sheet]}>
        {stampsOfSheet(sheet).map((d) => {
          const name = s.names[d.id] ?? d.id;
          // «Подорожі» й «Доставка» — по одній: вибрана марка на коробці (позначена), інші не беруться
          const taken = d.sheet === 'travel' ? destination : d.sheet === 'service' ? service : null;
          const one = !!taken;
          const chosen = one && taken === d.id;
          return (
            <button
              key={d.id}
              type="button"
              role="option"
              aria-selected={held === d.id}
              className={['stamp-card', d.shape === 'card' ? 'wide' : '', held === d.id ? 'held' : chosen ? 'chosen' : ''].filter(Boolean).join(' ')}
              disabled={(full && held !== d.id) || one}
              title={name}
              aria-label={s.stampLabel(name)}
              onClick={() => onPick(d.id)}
            >
              {d.shape === 'card' ? <StampThumb id={d.id} texts={texts} size={180} height={90} /> : <StampThumb id={d.id} texts={texts} size={60} />}
            </button>
          );
        })}
      </div>
      <div className="uf-print stamp-album-count">{s.count(count, max)}</div>
      <div className="uf-actions">
        <button type="button" className={removing ? 'uf-btn-quiet-paper on' : 'uf-btn-quiet-paper'} aria-pressed={removing} onClick={() => onRemoving(!removing)}>
          {removing ? s.removeOn : s.remove}
        </button>
        <button type="button" className="uf-btn-primary" onClick={onDone}>
          {s.done}
        </button>
      </div>
      {/* закладки-розділи, що стирчать праворуч з аркуша */}
      <div className="stamp-album-tabs" role="tablist" aria-label={s.kind}>
        {STAMP_SHEETS.map((sh) => (
          <button
            key={sh.id}
            type="button"
            role="tab"
            aria-selected={sheet === sh.id}
            className={sheet === sh.id ? 'stamp-tab active' : 'stamp-tab'}
            style={{ '--tab': sh.color } as React.CSSProperties}
            title={s.sheets[sh.id]}
            aria-label={s.sheets[sh.id]}
            onClick={() => onSheet(sh.id)}
          >
            <StampThumb id={sh.cover} texts={texts} size={26} />
          </button>
        ))}
      </div>
    </div>
  );
}

/** Картка з клавішами режиму марок (праворуч унизу) */
export function StampKeys() {
  const { t } = useI18n();
  const s = t.parcel.stamps;
  const rows: [React.ReactNode, string][] = [
    [<span className="sc-mouse">{s.mouseLeft}</span>, `${s.keys.stick} · ${s.keys.take}`],
    [<span className="sc-mouse">{s.wheel}</span>, s.keys.rotate],
    [
      <>
        <kbd className="sc-key">Q</kbd> <kbd className="sc-key">E</kbd>
      </>,
      s.keys.turnBox,
    ],
    [<span className="sc-mouse">{s.mouseRight}</span>, `${s.keys.putBack} · ${s.keys.remove}`],
    [<kbd className="sc-key">Esc</kbd>, s.keys.done],
  ];
  return (
    <div className="stamp-keys">
      {rows.map(([keys, what], i) => (
        <div key={i} className="stamp-keys-row">
          <span className="stamp-keys-keys">{keys}</span>
          <span className="stamp-keys-what">{what}</span>
        </div>
      ))}
    </div>
  );
}

/** Скільки повертає марку один «клац» коліщатка чи Q/E */
export const STAMP_TURN = Math.PI / 12;

interface StampStageProps {
  cursor: React.MutableRefObject<StampCursor>;
  held: string | null;
  texts: StampTexts;
  /** Клік (button 0 — лівий, 2 — правий) у точці екрана */
  onPress: (x: number, y: number, button: number) => void;
  onTurn: (by: number) => void;
  /** Q/E — обернути саму коробку на чверть (−1 — ліворуч, 1 — праворуч) */
  onTurnBox: (by: number) => void;
  onEscape: () => void;
  onToggleRemoving: () => void;
}

/** Прозорий шар над кадром: миша — для коробки, марка «в руці» — під курсором, поки вона не над гранню */
export function StampStage({ cursor, held, texts, onPress, onTurn, onTurnBox, onEscape, onToggleRemoving }: StampStageProps) {
  const layer = useRef<HTMLDivElement>(null);
  const inHand = useRef<HTMLDivElement>(null);
  const actions = useRef({ onPress, onTurn, onTurnBox, onEscape, onToggleRemoving });
  actions.current = { onPress, onTurn, onTurnBox, onEscape, onToggleRemoving };

  // марка в руці йде за мишею; над гранню коробки її показує сама коробка (прозорою, там, де ляже)
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const c = cursor.current;
      const el = inHand.current;
      if (el) {
        el.style.opacity = c.held && c.inside && !c.over ? '1' : '0';
        el.style.transform = `translate(${c.x}px, ${c.y}px) translate(-50%, -50%) rotate(${-(c.held?.rot ?? 0)}rad)`;
      }
      const l = layer.current;
      if (l) l.style.cursor = c.held ? 'none' : c.hot ? 'pointer' : 'default';
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [cursor]);

  // коліщатко крутить марку (не камеру): слухач не пасивний, щоб його можна було перехопити
  useEffect(() => {
    const el = layer.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.deltaY !== 0) actions.current.onTurn(e.deltaY > 0 ? -STAMP_TURN : STAMP_TURN);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // клавіші режиму — раніше за решту програми (Esc не закриває інше, Q/E/Del не йдуть далі)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      const a = actions.current;
      if (e.key === 'Escape') a.onEscape();
      else if (e.key === 'Delete' || e.key === 'Backspace') a.onToggleRemoving();
      // коробку — на чверть за одне натискання (затиснута клавіша не крутить її дзиґою)
      else if (e.code === 'KeyQ') {
        if (!e.repeat) a.onTurnBox(-1);
      } else if (e.code === 'KeyE') {
        if (!e.repeat) a.onTurnBox(1);
      }
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  return (
    <div
      ref={layer}
      className="stamp-stage"
      onPointerMove={(e) => {
        const c = cursor.current;
        c.x = e.clientX;
        c.y = e.clientY;
        c.inside = true;
      }}
      onPointerLeave={() => {
        cursor.current.inside = false;
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 && e.button !== 2) return;
        e.preventDefault();
        const c = cursor.current;
        c.x = e.clientX;
        c.y = e.clientY;
        c.inside = true;
        actions.current.onPress(e.clientX, e.clientY, e.button);
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div ref={inHand} className="stamp-in-hand" aria-hidden="true">
        {held && <StampThumb id={held} texts={texts} size={76} />}
      </div>
    </div>
  );
}
