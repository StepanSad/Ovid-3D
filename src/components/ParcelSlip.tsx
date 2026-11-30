// Накладна посилки — лінований аркуш ліворуч угорі полиці (коробка — під ним, у 3D): що в коробці, «Завершити»;
// потім «Кому» і «Надіслати»; при отриманні — від кого/кому, що всередині, «Розпакувати».
import React, { useEffect, useRef } from 'react';
import { useI18n } from '../i18n';
import './ParcelSlip.css';

export interface SlipBook {
  uuid: string;
  title: string;
  author?: string;
  /** Уже є на полиці (отримання) */
  have?: boolean;
}

export type SlipView =
  | { mode: 'pack'; books: SlipBook[] }
  /** bigger — клапани вперлись у книжки, перекладаємо в більшу коробку */
  | { mode: 'seal'; bigger?: boolean }
  /** weight — вага посилки (кг), paid — скільки кілограмів уже оплачено марками «Вага»; без них — без оплати за вагою */
  | {
      mode: 'address';
      to: string;
      withNotes: boolean;
      busy: boolean;
      weight?: number;
      paid?: number;
      destination?: string | null;
      service?: string | null;
    }
  | { mode: 'sent'; file: string }
  | { mode: 'receive'; to: string; withNotes: boolean; books: SlipBook[]; destination?: string | null; service?: string | null }
  | { mode: 'unpacking' }
  | { mode: 'unpacked'; added: number }
  | { mode: 'error'; message: string; receiving: boolean };

interface ParcelSlipProps {
  view: SlipView;
  /** Сам аркуш: полиця міряє його правий край і відсуває шафу праворуч */
  rootRef?: React.Ref<HTMLDivElement>;
  onTake?: (uuid: string) => void;
  onFinish?: () => void;
  onCancel?: () => void;
  onTo?: (to: string) => void;
  onWithNotes?: (on: boolean) => void;
  onSend?: () => void;
  onReopen?: () => void;
  onUnpack?: () => void;
  onClose?: () => void;
  /** «Наліпити марки…» — режим марок (коробка велика посередині, альбом замість накладної) */
  onStamps?: () => void;
}

export function ParcelSlip({ view, rootRef, onTake, onFinish, onCancel, onTo, onWithNotes, onSend, onReopen, onUnpack, onClose, onStamps }: ParcelSlipProps) {
  const { t } = useI18n();
  const p = t.parcel;
  const toRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (view.mode === 'address') toRef.current?.focus();
  }, [view.mode]);

  // оплата за вагою: 1 марка «Вага» = 1 кг
  const weight = view.mode === 'address' ? view.weight ?? 0 : 0;
  const paid = view.mode === 'address' ? view.paid ?? 0 : 0;
  const underpaid = weight > 0 && paid < weight;

  const kind =
    view.mode === 'address' || view.mode === 'sent'
      ? p.kindAddress
      : view.mode === 'receive' || view.mode === 'unpacking' || view.mode === 'unpacked' || (view.mode === 'error' && view.receiving)
        ? p.kindReceive
        : p.kindPack;

  const closeButton = (
    <div className="uf-actions">
      <button type="button" className="uf-btn-primary" onClick={onClose}>
        {p.done}
      </button>
    </div>
  );

  const list = (books: SlipBook[], take?: (uuid: string) => void) => (
    <div className="parcel-slip-list" role="list">
      {books.map((b) => (
        <div key={b.uuid} className="parcel-slip-item" role="listitem">
          <span className="parcel-slip-title">
            {b.title}
            {b.author && <span className="parcel-slip-author"> — {b.author}</span>}
          </span>
          {b.have && <span className="parcel-slip-have">{p.alreadyHave}</span>}
          {take && (
            <button type="button" className="parcel-slip-take" aria-label={p.take(b.title)} title={p.take(b.title)} onClick={() => take(b.uuid)}>
              ×
            </button>
          )}
        </div>
      ))}
    </div>
  );

  return (
    <div
      ref={rootRef}
      className="parcel-slip"
      role="dialog"
      aria-label={`${p.formNo} · ${kind}`}
      // набране в накладній не гортає полицю
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="uf-form-no">
        {p.formNo} <small>· {kind}</small>
      </div>

      {view.mode === 'pack' && (
        <>
          <div className="about-sub parcel-slip-hint">{p.packHint}</div>
          <div className="uf-print parcel-slip-count">{p.count(view.books.length)}</div>
          {view.books.length === 0 ? <div className="parcel-slip-status">{p.empty}</div> : list(view.books, onTake)}
          <div className="uf-actions">
            <button type="button" className="uf-btn-primary" disabled={view.books.length === 0} onClick={onFinish}>
              {p.finish}
            </button>
            <button type="button" className="uf-btn-quiet-paper" onClick={onCancel}>
              {p.cancel}
            </button>
          </div>
        </>
      )}

      {view.mode === 'seal' && (
        <div className="parcel-slip-status" role="status">
          {view.bigger ? p.sealingBigger : p.sealing}
        </div>
      )}

      {view.mode === 'address' && (
        <>
          <div className="uf-print">{p.toField}</div>
          <input
            ref={toRef}
            type="text"
            className="uf-input uf-input--title"
            value={view.to}
            maxLength={60}
            placeholder={p.toPlaceholder}
            onChange={(e) => onTo?.(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !view.busy && !underpaid) onSend?.();
            }}
          />
          <div className="uf-toggle-row parcel-slip-notes">
            <span className="uf-print">{p.notesLabel}</span>
            <div className="uf-toggle" role="radiogroup" aria-label={p.notesLabel}>
              <button
                type="button"
                role="radio"
                aria-checked={!view.withNotes}
                className={view.withNotes ? 'uf-toggle-btn' : 'uf-toggle-btn active'}
                onClick={() => onWithNotes?.(false)}
              >
                {p.notesOff}
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={view.withNotes}
                className={view.withNotes ? 'uf-toggle-btn active' : 'uf-toggle-btn'}
                onClick={() => onWithNotes?.(true)}
              >
                {p.notesOn}
              </button>
            </div>
          </div>
          {!view.withNotes && <div className="about-sub">{p.notesHint}</div>}
          <div className="parcel-slip-weight">
            <span className="uf-print">{p.where.label}</span>{' '}
            {view.destination ? (
              <span className="parcel-slip-where">{p.stamps.names[view.destination] ?? view.destination}</span>
            ) : (
              <span className="parcel-slip-weight-none">{p.where.none}</span>
            )}
          </div>
          <div className="parcel-slip-weight">
            <span className="uf-print">{p.carrier.label}</span>{' '}
            {view.service ? (
              <span className="parcel-slip-where">{p.stamps.names[view.service] ?? view.service}</span>
            ) : (
              <span className="parcel-slip-weight-none">{p.carrier.none}</span>
            )}
          </div>
          {weight > 0 && (
            <div className="parcel-slip-weight" role="status">
              <span className="uf-print">
                {p.weight.label} {p.weight.kg(weight)}
              </span>{' '}
              <span className={underpaid ? 'parcel-slip-weight-due' : 'parcel-slip-weight-ok'}>{underpaid ? p.weight.missing(weight - paid) : p.weight.paid}</span>
            </div>
          )}
          {onStamps && (
            <div className="parcel-slip-stamps">
              <button type="button" className="uf-link" disabled={view.busy} onClick={onStamps}>
                {p.stamps.button}
              </button>
            </div>
          )}
          <div className="uf-actions">
            <button type="button" className="uf-btn-primary" disabled={view.busy || underpaid} title={underpaid ? p.weight.rule : undefined} onClick={onSend}>
              {view.busy ? p.sending : p.send}
            </button>
            <button type="button" className="uf-btn-quiet-paper" disabled={view.busy} onClick={onReopen}>
              {p.reopen}
            </button>
          </div>
        </>
      )}

      {view.mode === 'sent' && (
        <>
          <div className="parcel-slip-status" role="status">
            {p.sent(view.file)}
          </div>
          {closeButton}
        </>
      )}

      {view.mode === 'receive' && (
        <>
          <div className="parcel-slip-to">{view.to ? p.receiveTo(view.to) : p.noAddressee}</div>
          {view.destination && (
            <div className="parcel-slip-weight">
              <span className="uf-print">{p.where.label}</span>{' '}
              <span className="parcel-slip-where">{p.stamps.names[view.destination] ?? view.destination}</span>
            </div>
          )}
          {view.service && (
            <div className="parcel-slip-weight">
              <span className="uf-print">{p.carrier.label}</span>{' '}
              <span className="parcel-slip-where">{p.stamps.names[view.service] ?? view.service}</span>
            </div>
          )}
          <div className="uf-print parcel-slip-count">
            {p.count(view.books.length)}
            {view.withNotes ? ` · ${p.withNotes}` : ''}
          </div>
          {list(view.books)}
          {view.books.every((b) => b.have) && <div className="about-sub">{p.nothingNew}</div>}
          <div className="uf-actions">
            <button type="button" className="uf-btn-primary" onClick={onUnpack}>
              {p.unpack}
            </button>
            <button type="button" className="uf-btn-quiet-paper" onClick={onCancel}>
              {p.notNow}
            </button>
          </div>
        </>
      )}

      {view.mode === 'unpacking' && <div className="parcel-slip-status">{p.unpacking}</div>}
      {view.mode === 'unpacked' && (
        <>
          <div className="parcel-slip-status" role="status">
            {p.unpacked(view.added)}
          </div>
          {closeButton}
        </>
      )}

      {view.mode === 'error' && (
        <>
          <div className="parcel-slip-status parcel-slip-error" role="alert">
            {view.message}
          </div>
          {closeButton}
        </>
      )}
    </div>
  );
}

export default ParcelSlip;
