// «Налаштування» → керування: клавіші читання можна перепризначити, як керування в грі (до двох на дію), огляд
// книжки — утримувати чи перемикати клавішу, вмикати кліком колесом, з поворотом камери чи лише зсувом. Аркуш у стилі
// «Про програму»; усе зберігається одразу (src/controls), книжка й довідка F1 підхоплюють зміни без перезапуску.
import React, { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import {
  HOLDABLE_ACTIONS,
  MAX_BINDINGS,
  READING_ACTIONS,
  TOOL_ACTIONS,
  actionLabel,
  assignBinding,
  bindingFromKeyDown,
  bindingLabel,
  bindingParts,
  clearBinding,
  defaultControls,
  getControls,
  isReserved,
  modifierBinding,
  setControls,
  useControls,
  type ActionId,
  type Controls,
  type KeyBinding,
} from '../controls/controls';
import { useBackdropClose } from './useBackdropClose';
import './AboutDialog.css';
import './ControlsDialog.css';

interface ControlsDialogProps {
  open: boolean;
  onClose: () => void;
}

/** Рядки «Клавіш читання»: огляд книжки має свій розділ */
const KEY_ROWS = READING_ACTIONS.filter((id) => id !== 'lookAround');

export const ControlsDialog: React.FC<ControlsDialogProps> = ({ open, onClose }) => {
  const { t } = useI18n();
  const c = t.controls;
  const space = t.shortcuts.keySpace;
  const controls = useControls();
  /** Яку клавішу зараз записуємо: дія і слот (0 — основна, 1 — додаткова) */
  const [capture, setCapture] = useState<{ id: ActionId; slot: number } | null>(null);
  /** Що сталося з останньою клавішею: забрано в іншої дії чи не можна призначити */
  const [note, setNote] = useState<string | null>(null);
  const docRef = useRef<HTMLDivElement>(null);
  const backdrop = useBackdropClose(onClose);

  useEffect(() => {
    if (!open) {
      setCapture(null);
      setNote(null);
      return;
    }
    docRef.current?.focus();
  }, [open]);

  // Запис клавіші: ловимо раніше за всіх (фаза захоплення на window) і далі не пускаємо — книжка позаду не гортається,
  // а Esc лише скасовує запис. Сам модифікатор (Shift…) — лише для дій, які тримають, і коли його відпустили сам.
  useEffect(() => {
    if (!capture) return;
    const holdable = HOLDABLE_ACTIONS.includes(capture.id);
    let pendingModifier: KeyBinding | null = null;
    const finish = (b: KeyBinding) => {
      setCapture(null);
      if (isReserved(b)) {
        setNote(c.reserved(bindingLabel(b, space)));
        return;
      }
      const { controls: next, displaced } = assignBinding(getControls(), capture.id, capture.slot, b);
      setControls(next);
      setNote(displaced ? c.displaced(bindingLabel(b, space), c.actions[displaced]) : null);
    };
    const onDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Escape') {
        setCapture(null);
        return;
      }
      const modifier = modifierBinding(e);
      if (modifier) {
        pendingModifier = holdable ? modifier : null;
        return;
      }
      pendingModifier = null;
      const b = bindingFromKeyDown(e);
      if (b) finish(b);
    };
    const onUp = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (pendingModifier && e.key === pendingModifier.code) finish(pendingModifier);
    };
    window.addEventListener('keydown', onDown, true);
    window.addEventListener('keyup', onUp, true);
    return () => {
      window.removeEventListener('keydown', onDown, true);
      window.removeEventListener('keyup', onUp, true);
    };
  }, [capture, c, space]);

  if (!open) return null;

  const update = (patch: Partial<Controls>) => setControls({ ...getControls(), ...patch });

  const start = (id: ActionId, slot: number) => {
    setNote(null);
    setCapture((cur) => (cur && cur.id === id && cur.slot === slot ? null : { id, slot }));
  };

  const slotButton = (id: ActionId, slot: number) => {
    const b = controls.bindings[id][slot];
    const name = c.actions[id];
    if (capture?.id === id && capture.slot === slot) {
      return (
        <button key={slot} type="button" className="controls-key controls-key--capture" onClick={() => setCapture(null)}>
          {c.press}
        </button>
      );
    }
    if (!b) {
      return (
        <button key={slot} type="button" className="controls-key controls-key--add" aria-label={c.addFor(name)} onClick={() => start(id, slot)}>
          + {c.add}
        </button>
      );
    }
    const label = bindingLabel(b, space);
    return (
      <span key={slot} className="controls-slot">
        <button type="button" className="controls-key" aria-label={c.change(name, label)} title={c.change(name, label)} onClick={() => start(id, slot)}>
          {bindingParts(b, space).map((part, i) => (
            <React.Fragment key={i}>
              {i > 0 && <span className="controls-plus">+</span>}
              <kbd>{part}</kbd>
            </React.Fragment>
          ))}
        </button>
        <button
          type="button"
          className="controls-clear"
          aria-label={c.clear(label)}
          title={c.clear(label)}
          onClick={() => {
            setNote(null);
            setControls(clearBinding(getControls(), id, slot));
          }}
        >
          ×
        </button>
      </span>
    );
  };

  /** Заповнені клавіші дії й одне місце «Додати», поки є вільний слот */
  const slots = (id: ActionId) =>
    Array.from({ length: Math.min(MAX_BINDINGS, controls.bindings[id].length + 1) }, (_, slot) => slotButton(id, slot));

  const row = (id: ActionId, label: string = c.actions[id]) => (
    <div key={id} className="controls-row" data-action={id}>
      <span className="controls-name">{label}</span>
      <span className="controls-slots">{slots(id)}</span>
    </div>
  );

  const choice = <V extends string>(label: string, options: [V, string][], value: V, onPick: (v: V) => void, testId: string) => (
    <div className="controls-row" data-testid={testId}>
      <span className="controls-name">{label}</span>
      <div className="uf-toggle" role="radiogroup" aria-label={label}>
        {options.map(([v, text]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={value === v}
            className={value === v ? 'uf-toggle-btn active' : 'uf-toggle-btn'}
            onClick={() => onPick(v)}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <div className="upload-modal-overlay about-overlay" {...backdrop}>
      <div
        ref={docRef}
        className="uf-doc about-doc controls-doc"
        role="dialog"
        aria-modal="true"
        aria-labelledby="controls-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        // клавіші тут не доходять до книжки позаду; Esc закриває аркуш (під час запису його ловить запис)
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          }
        }}
      >
        <div className="uf-form-no" id="controls-title">
          {c.formNo} <small>· {c.formKind}</small>
        </div>
        <div className="about-sub about-sub--plain controls-hint">{c.hint}</div>

        <div className="about-row controls-section" data-testid="controls-look">
          <div className="uf-print">{c.lookField}</div>
          {row('lookAround', c.lookKey)}
          {choice(c.lookModeLabel, [['hold', c.lookMode.hold], ['toggle', c.lookMode.toggle]], controls.lookMode, (v) => update({ lookMode: v }), 'controls-look-mode')}
          <div className="about-sub about-sub--plain controls-hint">{c.lookModeHint}</div>
          {choice(
            c.lookWheelLabel,
            [['on', c.lookWheel.on], ['off', c.lookWheel.off]],
            controls.lookWheel ? 'on' : 'off',
            (v) => update({ lookWheel: v === 'on' }),
            'controls-look-wheel'
          )}
          {choice(
            c.lookRotateLabel,
            [['off', c.lookRotate.off], ['on', c.lookRotate.on]],
            controls.lookRotate ? 'on' : 'off',
            (v) => update({ lookRotate: v === 'on' }),
            'controls-look-rotate'
          )}
          <div className="about-sub about-sub--plain controls-hint">{c.lookRotateHint}</div>
        </div>

        <div className="about-row controls-section" data-testid="controls-keys">
          <div className="uf-print">{c.keysField}</div>
          {KEY_ROWS.map((id) => row(id))}
        </div>

        <div className="about-row controls-section" data-testid="controls-tools">
          <div className="uf-print">{c.toolsField(actionLabel(controls, 'notes', space))}</div>
          {TOOL_ACTIONS.map((id) => row(id))}
        </div>

        {note && (
          <div className="controls-note" role="status">
            {note}
          </div>
        )}

        <div className="uf-actions controls-actions">
          <button
            type="button"
            className="about-btn"
            onClick={() => {
              setCapture(null);
              setNote(null);
              setControls(defaultControls());
            }}
          >
            {c.reset}
          </button>
          <button type="button" className="uf-btn-primary" onClick={onClose}>
            {c.done}
          </button>
        </div>
        <div className="uf-hole" />
      </div>
    </div>
  );
};

export default ControlsDialog;
