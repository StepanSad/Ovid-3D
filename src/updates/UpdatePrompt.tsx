// Вікно «Вийшла нова версія»: з'являється лише раз на версію (див. shouldPromptUpdate). Оновлює людина сама —
// тут кнопкою «Оновити» або пізніше в «Про програму»; нічого не ставиться без її відома.
import React, { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { releaseNotesUrl } from '../about/aboutInfo';
import { ExternalLink } from '../components/AboutDialog';
import { useBackdropClose } from '../components/useBackdropClose';
import type { UpdateState } from './updateState';
import '../components/AboutDialog.css';

interface UpdatePromptProps {
  state: UpdateState;
  /** Почати завантаження знайденої версії */
  onUpdate: () => void;
  /** Перезапустити програму й поставити завантажене */
  onInstall: () => void;
  /** Перевірити ще раз (після помилки) */
  onCheck: () => void;
  /** Закрити вікно; стабільна функція (useCallback) */
  onLater: () => void;
}

export function UpdatePrompt({ state, onUpdate, onInstall, onCheck, onLater }: UpdatePromptProps) {
  const { t } = useI18n();
  const u = t.updates;
  const [requested, setRequested] = useState(false);
  const installing = useRef(false);
  const docRef = useRef<HTMLDivElement>(null);
  const backdrop = useBackdropClose(onLater);
  const version = state.version ?? '';

  useEffect(() => {
    docRef.current?.focus();
    // Esc — те саме, що «Пізніше»; перехоплюємо раніше за обробники полиці
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onLater();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onLater]);

  // «Оновити» натиснули тут: щойно завантажилось — перезапускаємо й ставимо
  useEffect(() => {
    if (requested && state.status === 'downloaded' && !installing.current) {
      installing.current = true;
      onInstall();
    }
  }, [requested, state.status, onInstall]);

  // Помилка скидає намір: після «Спробувати ще» людина знову сама натисне «Оновити»
  useEffect(() => {
    if (state.status === 'error') setRequested(false);
  }, [state.status]);

  const update = () => {
    setRequested(true);
    if (state.status === 'available') onUpdate();
  };

  const notesUrl = version ? releaseNotesUrl(version) : null;
  // Окремі key: інакше React перевикористовує ту саму кнопку, і темна «Оновити» плавно «перетікає» в «Пізніше»
  const later = (
    <button key="later" type="button" className="about-btn" onClick={onLater}>
      {u.promptLater}
    </button>
  );

  let text: string = u.promptText;
  let actions: React.ReactNode = null;
  switch (state.status) {
    case 'available':
      actions = (
        <>
          <button key="update" type="button" className="about-btn about-btn--primary" onClick={update}>
            {u.promptUpdate}
          </button>
          {later}
        </>
      );
      break;
    case 'downloading':
      text = u.downloading(state.progress ?? 0);
      actions = later;
      break;
    case 'downloaded':
      if (requested) {
        text = u.promptRestarting;
      } else {
        text = u.downloaded(version);
        actions = (
          <>
            <button key="update" type="button" className="about-btn about-btn--primary" onClick={update}>
              {u.restart}
            </button>
            {later}
          </>
        );
      }
      break;
    case 'error':
      text = u.promptError;
      actions = (
        <>
          <button key="retry" type="button" className="about-btn about-btn--primary" onClick={onCheck}>
            {u.retry}
          </button>
          {later}
        </>
      );
      break;
    default:
      actions = later;
  }

  return (
    <div className="upload-modal-overlay about-overlay" {...backdrop}>
      <div
        ref={docRef}
        className="uf-doc about-doc update-doc"
        role="dialog"
        aria-modal="true"
        aria-labelledby="update-prompt-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') e.stopPropagation();
        }}
      >
        <div className="uf-form-no">
          {u.promptFormNo} <small>· {t.whatsNew.formKind(version)}</small>
        </div>
        <div className="about-row">
          <div className="about-name update-title" id="update-prompt-title">
            {u.promptTitle(version)}
          </div>
          <div className="about-update-text" role="status" aria-live="polite">
            {text}
          </div>
          {state.status === 'error' && state.error && <div className="about-sub">{state.error}</div>}
          {state.status === 'downloading' && (
            <div className="about-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={state.progress ?? 0}>
              <div className="about-progress-bar" style={{ width: `${state.progress ?? 0}%` }} />
            </div>
          )}
          {actions && <div className="about-actions">{actions}</div>}
          {notesUrl && (
            <div className="about-sub">
              <ExternalLink href={notesUrl}>{u.whatsNew}</ExternalLink>
            </div>
          )}
        </div>
        <div className="about-sub update-note">{u.promptLaterNote}</div>
        <div className="uf-hole" />
      </div>
    </div>
  );
}

export default UpdatePrompt;
