// «Резервна копія бібліотеки» (меню «?»): зберегти всю бібліотеку одним файлом .ovbak або відновити з нього. Посилку
// (.ovd) тут не відновлюємо — для неї «Отримати посилку».
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { backupErrorText, writeText } from '../backup/backupText';
import { BACKUP_EXT, planImport, readBackup, type BackupContents, type ImportPlan, type ImportResult } from '../backup/libraryBackup';
import { saveLibraryBackup } from '../backup/saveBackup';
import type { WriteState } from '../utils/downloadBlob';
import { useBackdropClose } from './useBackdropClose';
import './AboutDialog.css';

type State =
  | { step: 'idle' }
  | { step: 'saving'; done: number; total: number }
  | { step: 'saved'; books: number }
  | { step: 'reading' }
  | { step: 'plan'; contents: BackupContents; plan: ImportPlan }
  | { step: 'restoring' }
  | { step: 'done'; result: ImportResult }
  | { step: 'error'; message: string };

interface BackupDialogProps {
  open: boolean;
  /** Стабільна функція (useCallback) */
  onClose: () => void;
  /** Копія, перетягнута у вікно, — одразу читаємо й показуємо, що вона відновить */
  initial?: File | null;
  /** Відновити: імпорт і розкладання нових книжок по полиці */
  onRestore: (contents: BackupContents) => Promise<ImportResult>;
  /** Перезавантажити сторінку (шафа й налаштування з копії набувають чинності) */
  reload?: () => void;
}

export function BackupDialog({ open, onClose, initial, onRestore, reload = () => window.location.reload() }: BackupDialogProps) {
  const { t } = useI18n();
  const b = t.backup;
  const [state, setState] = useState<State>({ step: 'idle' });
  // що сталося з файлом після вікна «Зберегти як» (лише в програмі)
  const [write, setWrite] = useState<WriteState | null>(null);
  // «стежка» за записом файлу: save() кладе сюди функцію «перестати стежити», stop() викликає її (двічі — марно, не шкодить)
  const watch = useMemo(() => {
    let stopper: (() => void) | undefined;
    return {
      set: (fn: () => void) => {
        stopper = fn;
      },
      stop: () => {
        const fn = stopper;
        stopper = undefined;
        fn?.();
      },
    };
  }, []);
  const docRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const busy = state.step === 'saving' || state.step === 'restoring' || state.step === 'reading';
  // зайнято (пишемо чи відновлюємо) — вікно не закриваємо
  const close = useCallback(() => {
    if (!busy) onClose();
  }, [busy, onClose]);
  const backdrop = useBackdropClose(close);

  const errorText = useCallback((e: unknown): string => backupErrorText(b, e), [b]);

  /** Прочитати файл копії й показати, що відновиться (нічого ще не змінює) */
  const pick = useCallback(
    async (file: File) => {
      setState({ step: 'reading' });
      try {
        const contents = await readBackup(file);
        // посилку (навіть перейменовану на .ovbak) як копію не відновлюємо
        if (contents.library.parcel) {
          setState({ step: 'error', message: b.errIsParcel });
          return;
        }
        setState({ step: 'plan', contents, plan: await planImport(contents) });
      } catch (e) {
        setState({ step: 'error', message: errorText(e) });
      }
    },
    [b, errorText]
  );

  // щоразу, коли вікно відкривають: спочатку, а з перетягнутою копією — одразу її план
  const pickRef = useRef(pick);
  pickRef.current = pick;
  useEffect(() => {
    if (!open) return;
    watch.stop();
    setWrite(null);
    setState({ step: 'idle' });
    if (initial) void pickRef.current(initial);
    docRef.current?.focus();
  }, [open, initial, watch]);

  // вікно закрили чи прибрали — за записом файлу більше не стежимо
  useEffect(() => {
    if (!open) watch.stop();
  }, [open, watch]);
  useEffect(() => () => watch.stop(), [watch]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, close]);

  if (!open) return null;

  const save = async () => {
    watch.stop();
    setWrite(null);
    setState({ step: 'saving', done: 0, total: 0 });
    try {
      const saved = await saveLibraryBackup(b.filePrefix, (done, total) => setState({ step: 'saving', done, total }), setWrite);
      watch.set(saved.stop);
      setState({ step: 'saved', books: saved.books });
    } catch (e) {
      setState({ step: 'error', message: errorText(e) });
    }
  };

  const restore = async (contents: BackupContents) => {
    setState({ step: 'restoring' });
    try {
      setState({ step: 'done', result: await onRestore(contents) });
    } catch (e) {
      setState({ step: 'error', message: errorText(e) });
    }
  };

  const status = (): string | null => {
    switch (state.step) {
      case 'saving':
        return b.saving(state.done, state.total);
      case 'saved':
        if (state.books === 0) return b.empty;
        return write ? writeText(b, write) : b.saved(state.books);
      case 'reading':
        return b.reading;
      case 'plan':
        return b.plan(state.plan.total, state.plan.added, state.plan.newer);
      case 'restoring':
        return b.restoring;
      case 'done': {
        const r = state.result;
        return r.added || r.updated || r.annotations || r.closet || r.settings ? b.done(r.added, r.updated) : b.nothing;
      }
      case 'error':
        return state.message;
      default:
        return null;
    }
  };

  // шафа й налаштування з копії набувають чинності після перезавантаження сторінки
  const needsReload = state.step === 'done' && (state.result.closet || state.result.settings > 0);
  const text = status();
  // не вдалося записати файл — теж помилка, а не підсумок
  const failed = state.step === 'error' || (state.step === 'saved' && state.books > 0 && write?.state === 'failed');

  return (
    <div className="upload-modal-overlay about-overlay" {...backdrop}>
      <div
        ref={docRef}
        className="uf-doc about-doc backup-doc"
        role="dialog"
        aria-modal="true"
        aria-labelledby="backup-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') e.stopPropagation();
        }}
      >
        <div className="uf-form-no">
          {b.formNo} <small>· {b.formKind}</small>
        </div>
        <div className="about-row">
          <div className="about-name update-title" id="backup-title">
            {b.title}
          </div>
          <div className="about-update-text">{b.text}</div>
        </div>
        {text && (
          <div className="about-row">
            <div className={failed ? 'about-value backup-error' : 'about-value'} role={failed ? 'alert' : 'status'}>
              {text}
            </div>
            {state.step === 'plan' && <div className="about-sub">{b.restoreRule}</div>}
            {state.step === 'saved' && state.books > 0 && write?.state === 'written' && write.path && (
              <div className="about-sub error-detail" data-testid="backup-path">
                {write.path}
              </div>
            )}
          </div>
        )}
        <div className="about-actions">
          {state.step === 'plan' ? (
            <button type="button" className="about-btn about-btn--primary" onClick={() => void restore(state.contents)}>
              {b.apply}
            </button>
          ) : state.step === 'done' ? (
            <button type="button" className="about-btn about-btn--primary" onClick={needsReload ? reload : onClose}>
              {needsReload ? b.reload : b.close}
            </button>
          ) : (
            <>
              <button type="button" className="about-btn about-btn--primary" disabled={busy} onClick={() => void save()}>
                {b.save}
              </button>
              <button type="button" className="about-btn" disabled={busy} onClick={() => fileRef.current?.click()}>
                {b.restore}
              </button>
            </>
          )}
          {state.step !== 'done' && (
            <button type="button" className="about-btn" disabled={busy} onClick={onClose}>
              {b.close}
            </button>
          )}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept={`.${BACKUP_EXT}`}
          style={{ display: 'none' }}
          data-testid="backup-file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void pick(file);
          }}
        />
        <div className="uf-hole" />
      </div>
    </div>
  );
}

export default BackupDialog;
