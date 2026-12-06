import React, { useState, useEffect } from 'react';
import './TitleBar.css';
import type { AppInfo } from '../about/aboutInfo';
import type { UpdateState } from '../updates/updateState';
import type { DownloadState } from '../utils/downloadBlob';

interface TitleBarProps {
  title?: string;
}

declare global {
  interface Window {
    electronAPI?: {
      minimize: () => void;
      maximizeToggle: () => void;
      close: () => void;
      isMaximized: () => Promise<boolean>;
      toggleFullscreen: () => void;
      onMaximizeChange: (callback: (isMax: boolean) => void) => () => void;
      /** Версія й середовище з головного процесу (public/electron.js). */
      getAppInfo?: () => Promise<AppInfo>;
      /** Відкрити https-посилання в системному браузері; false, якщо адресу відхилено. */
      openExternal?: (url: string) => Promise<boolean>;
      /** Автооновлення (public/updater.js): поточний стан, дії та підписка на зміни. */
      getUpdateState?: () => Promise<UpdateState>;
      checkForUpdates?: () => Promise<UpdateState>;
      downloadUpdate?: () => Promise<UpdateState>;
      installUpdate?: () => Promise<boolean>;
      onUpdateState?: (callback: (state: UpdateState) => void) => () => void;
      /** Скільки місця вільно на диску профілю (null — дізнатися не вдалося). */
      getFreeSpace?: () => Promise<{ free: number; drive?: string } | null>;
      /** Хід запису файлу, який користувач зберігає (public/download-report.js). */
      onDownloadState?: (callback: (state: DownloadState) => void) => () => void;
    };
  }
}

export const TitleBar: React.FC<TitleBarProps> = ({ title = 'OVID READER' }) => {
  const [isMaximized, setIsMaximized] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    // Функція визначення чи вікно у повному екрані
    const checkFullscreen = () => {
      // У режимі Fullscreen висота вікна збігається з повною висотою екрана монітора (screen.height)
      const isFull =
        Math.abs(window.innerHeight - window.screen.height) <= 3 ||
        Math.abs(window.outerHeight - window.screen.height) <= 3;
      
      setIsFullscreen(isFull);
    };

    // Перевіряємо при старті
    checkFullscreen();

    // Слухаємо зміну розмірів вікна (спрацьовує при F11 та кнопці повного екрана)
    window.addEventListener('resize', checkFullscreen);

    // Стандартна перевірка максимізації через Electron
    if (window.electronAPI) {
      window.electronAPI.isMaximized().then((max) => {
        setIsMaximized(max);
      });

      const unsubscribe = window.electronAPI.onMaximizeChange((max) => {
        setIsMaximized(max);
      });

      return () => {
        window.removeEventListener('resize', checkFullscreen);
        unsubscribe?.();
      };
    }

    return () => {
      window.removeEventListener('resize', checkFullscreen);
    };
  }, []);

  // Якщо повний екран — TitleBar не відображається
  if (isFullscreen) {
    return null;
  }

  const handleMinimize = () => {
    window.electronAPI?.minimize();
  };

  const handleMaximizeToggle = () => {
    window.electronAPI?.maximizeToggle();
  };

  const handleClose = () => {
    window.electronAPI?.close();
  };

  const handleFullscreen = () => {
    window.electronAPI?.toggleFullscreen();
  };

  return (
    <header className="titlebar-root">
      {/* Зона перетягування вікна (Drag region) */}
      <div className="titlebar-drag-region" onDoubleClick={handleMaximizeToggle}>
        <div className="titlebar-brand">
          <svg
            className="titlebar-logo-icon"
            viewBox="0 0 24 24"
            width="15"
            height="15"
            fill="none"
            stroke="#dfb76c"
            strokeWidth="2"
          >
            <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
            <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
          </svg>
          <span className="titlebar-title">{title}</span>
        </div>
      </div>

      {/* Кнопки керування */}
      <div className="titlebar-controls">
        {/* Повний екран (F11) */}
        <button
          className="titlebar-btn"
          onClick={handleFullscreen}
          title="Повний екран (F11)"
          aria-label="Fullscreen"
        >
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M1.5 5.5v-4h4m5 0h4v4m0 5v4h-4m-5 0h-4v-4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>

        {/* Згорнути (-) */}
        <button
          className="titlebar-btn"
          onClick={handleMinimize}
          title="Згорнути"
          aria-label="Minimize"
        >
          <svg width="10" height="1" viewBox="0 0 10 1" fill="currentColor">
            <rect width="10" height="1" />
          </svg>
        </button>

        {/* Розгорнути / Відновити (□ / ❐) */}
        <button
          className="titlebar-btn"
          onClick={handleMaximizeToggle}
          title={isMaximized ? 'Відновити' : 'Розгорнути'}
          aria-label="Maximize / Restore"
        >
          {isMaximized ? (
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.1">
              <path d="M2.5 2.5H8.5V8.5H2.5Z" />
              <path d="M3.5 1.5H9.5V7.5" />
            </svg>
          ) : (
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.1">
              <rect x="1" y="1" width="8" height="8" />
            </svg>
          )}
        </button>

        {/* Закрити (✕) */}
        <button
          className="titlebar-btn titlebar-btn--close"
          onClick={handleClose}
          title="Закрити"
          aria-label="Close"
        >
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.2">
            <path d="M1 1L9 9M9 1L1 9" strokeLinecap="round" />
          </svg>
        </button>
      </div>
    </header>
  );
};

export default TitleBar;