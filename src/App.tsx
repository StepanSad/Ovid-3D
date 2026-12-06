import React from 'react';
import { BookShelf } from './components/BookShelf';
import { TitleBar } from './components/TitleBar';
import ErrorBoundary from './components/ErrorBoundary';
import { I18nProvider } from './i18n';
import './App.css';

function MainApp() {
  return (
    <div
      style={{
        width: '100vw',
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        background: '#171210',
      }}
    >
      <TitleBar />

      <div style={{ flex: 1, position: 'relative', overflow: 'hidden' }}>
        {/* помилка рендеру полиці чи читанки не лишає чорне вікно; заголовок із кнопками вікна — поза запобіжником */}
        <ErrorBoundary>
          <BookShelf />
        </ErrorBoundary>
      </div>
    </div>
  );
}

export function App() {
  return (
    <I18nProvider>
      <MainApp />
    </I18nProvider>
  );
}

export default App;