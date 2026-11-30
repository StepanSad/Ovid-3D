import React, { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import {
  ABOUT,
  AppInfo,
  formatRuntimeLine,
  formatVersionReport,
  licenseParagraphs,
  loadAppInfo,
  openExternalLink,
  releaseNotesUrl,
} from '../about/aboutInfo';
import { LICENSE_TEXT } from '../about/licenseText';
import { useUpdateState } from '../updates/useUpdateState';
import { useBackdropClose } from './useBackdropClose';
import { WHATS_NEW_VERSION } from './whatsNew/whatsNew';
import './AboutDialog.css';

const LICENSE_PARAGRAPHS = licenseParagraphs(LICENSE_TEXT);

interface AboutDialogProps {
  open: boolean;
  onClose: () => void;
  /** Відкрити «Що нового» ще раз — для тих, хто проґавив його після оновлення */
  onShowWhatsNew?: () => void;
}

// PUBLIC_URL: '' у dev-сервері, '.' у зібраному Electron (homepage "./").
const LOGO_SRC = `${process.env.PUBLIC_URL || ''}/android-chrome-192x192.png`;

/** Посилання назовні: відкривається у звичайному браузері, а не у вікні програми */
export const ExternalLink: React.FC<{ href: string; children: React.ReactNode }> = ({ href, children }) => (
  <a
    className="about-link"
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    onClick={(e) => {
      e.preventDefault();
      void openExternalLink(href);
    }}
  >
    {children}
  </a>
);

/** Рядок «Оновлення»: стан, прогрес і кнопки (перевірити, завантажити, перезапустити). */
const UpdateRow: React.FC = () => {
  const { t } = useI18n();
  const { state, check, download, install } = useUpdateState();
  const u = t.updates;
  const notesUrl = state.version ? releaseNotesUrl(state.version) : null;
  const notesLink = notesUrl ? <ExternalLink href={notesUrl}>{u.whatsNew}</ExternalLink> : null;

  let text = '';
  let actions: React.ReactNode = null;
  switch (state.status) {
    case 'disabled':
      text = u.disabled;
      break;
    case 'idle':
      text = u.idle;
      actions = (
        <button type="button" className="about-btn" onClick={check}>
          {u.check}
        </button>
      );
      break;
    case 'checking':
      text = u.checking;
      break;
    case 'not-available':
      text = u.upToDate;
      actions = (
        <button type="button" className="about-btn" onClick={check}>
          {u.checkAgain}
        </button>
      );
      break;
    case 'available':
      text = u.available(state.version ?? '');
      actions = (
        <>
          <button type="button" className="about-btn about-btn--primary" onClick={download}>
            {u.download}
          </button>
          {notesLink}
        </>
      );
      break;
    case 'downloading':
      text = u.downloading(state.progress ?? 0);
      break;
    case 'downloaded':
      text = u.downloaded(state.version ?? '');
      actions = (
        <>
          <button type="button" className="about-btn about-btn--primary" onClick={install}>
            {u.restart}
          </button>
          {notesLink}
        </>
      );
      break;
    case 'error':
      text = u.error;
      actions = (
        <button type="button" className="about-btn" onClick={check}>
          {u.retry}
        </button>
      );
      break;
  }

  return (
    <div className="about-row" data-testid="about-updates" data-status={state.status}>
      <div className="uf-print">{u.field}</div>
      <div className="about-update-text" role="status" aria-live="polite">
        {text}
      </div>
      {state.status === 'error' && state.error && <div className="about-sub">{state.error}</div>}
      {state.status === 'downloading' && (
        <div
          className="about-progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={state.progress ?? 0}
        >
          <div className="about-progress-bar" style={{ width: `${state.progress ?? 0}%` }} />
        </div>
      )}
      {actions && <div className="about-actions">{actions}</div>}
    </div>
  );
};

/** Сторінка «Про програму» у стилі паперового бланка Ovid (оверлей і аркуш беруться з BookShelf.css). */
export const AboutDialog: React.FC<AboutDialogProps> = ({ open, onClose, onShowWhatsNew }) => {
  const { t } = useI18n();
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [licenseOpen, setLicenseOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const docRef = useRef<HTMLDivElement>(null);
  const copiedTimer = useRef<number | undefined>(undefined);
  const backdrop = useBackdropClose(onClose);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    loadAppInfo().then((value) => {
      if (alive) setInfo(value);
    });
    return () => {
      alive = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      setLicenseOpen(false);
      setCopied(false);
      return;
    }
    docRef.current?.focus();
    // Esc закриває лише цю сторінку: перехоплюємо подію раніше за обробники полиці й читання.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  useEffect(() => () => window.clearTimeout(copiedTimer.current), []);

  if (!open) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(formatVersionReport(info ?? { version: '?' }));
      setCopied(true);
      window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* буфер обміну недоступний: нічого не робимо */
    }
  };

  // Tab не виходить за межі сторінки, поки вона відкрита.
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab') return;
    const nodes = docRef.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled])');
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

  const runtime = info ? formatRuntimeLine(info) : '';

  return (
    <div className="upload-modal-overlay about-overlay" {...backdrop}>
      <div
        ref={docRef}
        className="uf-doc about-doc"
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="uf-form-no" id="about-title">
          {t.about.formNo} <small>· {t.about.formKind}</small>
        </div>

        <div className="about-brand">
          <img className="about-logo" src={LOGO_SRC} alt="" width={56} height={56} draggable={false} />
          <div>
            <div className="about-name">{ABOUT.appName}</div>
            <div className="about-tagline">{t.about.tagline}</div>
          </div>
        </div>

        <div className="about-row">
          <div className="uf-print">{t.about.versionField}</div>
          <div className="about-value" data-testid="about-version">
            {info ? info.version : '…'}
          </div>
          {runtime && <div className="about-sub">{runtime}</div>}
          {onShowWhatsNew && (
            <div className="about-actions">
              <button type="button" className="about-btn" onClick={onShowWhatsNew}>
                {t.about.whatsNewButton(WHATS_NEW_VERSION)}
              </button>
            </div>
          )}
        </div>

        <UpdateRow />

        <div className="about-row">
          <div className="uf-print">{t.about.developerField}</div>
          <div className="about-value">{ABOUT.developer}</div>
        </div>

        <div className="about-row">
          <div className="uf-print">{t.about.contactField}</div>
          <div className="about-value">
            Telegram: <ExternalLink href={ABOUT.telegramUrl}>{ABOUT.telegramHandle}</ExternalLink>
          </div>
          <div className="about-sub">{t.about.contactNote}</div>
        </div>

        {ABOUT.repoUrl && (
          <div className="about-row">
            <div className="uf-print">{t.about.sourceField}</div>
            <div className="about-value">
              <ExternalLink href={ABOUT.repoUrl}>{ABOUT.repoUrl.replace(/^https:\/\/(www\.)?/, '')}</ExternalLink>
            </div>
          </div>
        )}

        <div className="about-row">
          <div className="uf-print">{t.about.basedOnField}</div>
          <div className="about-value">
            <ExternalLink href={ABOUT.originalUrl}>
              {ABOUT.originalName} · {ABOUT.originalRepo}
            </ExternalLink>
          </div>
          <div className="about-sub">{t.about.basedOnText}</div>
        </div>

        <div className="about-row">
          <div className="uf-print">{t.about.licenseField}</div>
          <div className="about-value">
            {ABOUT.licenseName} · {ABOUT.licenseCopyright}
          </div>
          <div className="about-sub">{t.about.licenseSummary}</div>
          <button
            type="button"
            className="about-toggle"
            aria-expanded={licenseOpen}
            onClick={() => setLicenseOpen((v) => !v)}
          >
            {licenseOpen ? t.about.hideLicense : t.about.showLicense}
          </button>
          {licenseOpen && (
            <div className="about-license" data-testid="about-license" role="region" aria-label={t.about.licenseField} tabIndex={0}>
              {LICENSE_PARAGRAPHS.map((paragraph, i) => (
                <p key={i}>{paragraph}</p>
              ))}
            </div>
          )}
        </div>

        <div className="about-row">
          <div className="uf-print">{t.about.thirdPartyField}</div>
          <div className="about-sub about-sub--plain">{t.about.thirdPartyText}</div>
        </div>

        <div className="uf-actions">
          <button type="button" className="uf-btn-primary" onClick={onClose}>
            {t.common.close}
          </button>
          <button type="button" className="uf-btn-quiet-paper" onClick={handleCopy}>
            {copied ? t.about.copied : t.about.copyInfo}
          </button>
        </div>
        <div className="uf-hole" />
      </div>
    </div>
  );
};

export default AboutDialog;
