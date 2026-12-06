// Запобіжник: помилка рендеру не лишає чорне вікно. Пояснення, «Перезапустити» й «Зберегти резервну копію» — книжки
// лежать у базі, тож їх можна зберегти навіть тоді, коли полиця не намалювалась.
import React, { Component, ErrorInfo, ReactNode } from 'react';
import { detectLocale, getMessages } from '../i18n';
import { BackupError } from '../backup/libraryBackup';
import { saveLibraryBackup } from '../backup/saveBackup';
import './AboutDialog.css';

type Save = { step: 'idle' } | { step: 'saving' } | { step: 'saved'; books: number } | { step: 'failed'; message: string };

interface Props {
  children?: ReactNode;
  /** Перезапустити сторінку (у тестах — підміна) */
  reload?: () => void;
}

interface State {
  error: Error | null;
  save: Save;
}

class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, save: { step: 'idle' } };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Помилка інтерфейсу:', error, info.componentStack);
  }

  private restart = () => (this.props.reload ?? (() => window.location.reload()))();

  private save = async () => {
    const t = getMessages(detectLocale());
    this.setState({ save: { step: 'saving' } });
    try {
      const { books } = await saveLibraryBackup(t.backup.filePrefix);
      this.setState({ save: { step: 'saved', books } });
    } catch (e) {
      const message =
        e instanceof BackupError && e.code === 'too-big' ? t.backup.errTooBig : t.backup.errFailed(e instanceof Error ? e.message : String(e));
      this.setState({ save: { step: 'failed', message } });
    }
  };

  render() {
    const { error, save } = this.state;
    if (!error) return this.props.children;
    // клас не може викликати useI18n — мову беремо напряму: екран рідкісний, реактивність не потрібна
    const t = getMessages(detectLocale());
    const e = t.errorScreen;
    return (
      <div className="error-screen">
        <div className="uf-doc about-doc error-doc" role="alertdialog" aria-labelledby="error-title">
          <div className="uf-form-no">
            {t.backup.formNo} <small>· {e.formKind}</small>
          </div>
          <div className="about-row">
            <div className="about-name update-title" id="error-title">
              {e.title}
            </div>
            <div className="about-update-text">{e.text}</div>
            <div className="about-sub error-detail">{error.message.slice(0, 200)}</div>
          </div>
          {save.step !== 'idle' && (
            <div className="about-row">
              <div className={save.step === 'failed' ? 'about-value backup-error' : 'about-value'} role="status">
                {save.step === 'saving' ? t.backup.saving(0, 0) : save.step === 'saved' ? t.backup.saved(save.books) : save.message}
              </div>
            </div>
          )}
          <div className="about-actions">
            <button type="button" className="about-btn about-btn--primary" onClick={this.restart}>
              {e.restart}
            </button>
            <button type="button" className="about-btn" disabled={save.step === 'saving'} onClick={() => void this.save()}>
              {e.save}
            </button>
          </div>
          <div className="uf-hole" />
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
