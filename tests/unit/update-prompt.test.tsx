import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { UpdatePrompt } from '../../src/updates/UpdatePrompt';
import { shouldPromptUpdate, type UpdateState } from '../../src/updates/updateState';
import { I18nProvider } from '../../src/i18n';

const state = (patch: Partial<UpdateState>): UpdateState => ({
  status: 'available',
  version: '1.4.0',
  progress: null,
  error: null,
  checkedAt: 1,
  ...patch,
});

function renderPrompt(s: UpdateState) {
  const handlers = { onUpdate: vi.fn(), onInstall: vi.fn(), onCheck: vi.fn(), onLater: vi.fn() };
  const ui = (next: UpdateState) => (
    <I18nProvider>
      <UpdatePrompt state={next} {...handlers} />
    </I18nProvider>
  );
  const utils = render(ui(s));
  return { ...handlers, rerender: (next: UpdateState) => utils.rerender(ui(next)) };
}

beforeEach(() => {
  localStorage.setItem('ovid_locale', 'uk');
});

afterEach(() => {
  cleanup();
});

describe('shouldPromptUpdate', () => {
  it('asks once per found version, and only when nothing else is going on', () => {
    expect(shouldPromptUpdate(state({}), null, false)).toBe(true);
    expect(shouldPromptUpdate(state({ status: 'downloaded' }), '1.3.0', false)).toBe(true);
    expect(shouldPromptUpdate(state({}), '1.4.0', false)).toBe(false);
    expect(shouldPromptUpdate(state({}), null, true)).toBe(false);
    expect(shouldPromptUpdate(state({ status: 'not-available', version: null }), null, false)).toBe(false);
    expect(shouldPromptUpdate(state({ status: 'downloading' }), null, false)).toBe(false);
  });
});

describe('UpdatePrompt', () => {
  it('offers the found version: «Оновити» starts the download, «Пізніше» closes', () => {
    const h = renderPrompt(state({}));
    expect(screen.getByRole('dialog')).toHaveTextContent('Вийшла нова версія — 1.4.0');
    fireEvent.click(screen.getByRole('button', { name: 'Оновити' }));
    expect(h.onUpdate).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Пізніше' }));
    expect(h.onLater).toHaveBeenCalledTimes(1);
  });

  it('shows the download and restarts by itself once the requested update is ready', () => {
    const h = renderPrompt(state({}));
    fireEvent.click(screen.getByRole('button', { name: 'Оновити' }));
    h.rerender(state({ status: 'downloading', progress: 42 }));
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '42');
    expect(screen.queryByRole('button', { name: 'Оновити' })).toBeNull();
    h.rerender(state({ status: 'downloaded', progress: 100 }));
    expect(h.onInstall).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog')).toHaveTextContent('перезапускаємо');
    h.rerender(state({ status: 'downloaded', progress: 100 }));
    expect(h.onInstall).toHaveBeenCalledTimes(1);
  });

  it('does not restart on its own when the update was downloaded elsewhere; the button does', () => {
    const h = renderPrompt(state({ status: 'downloaded', progress: 100 }));
    expect(h.onInstall).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Перезапустити й оновити' }));
    expect(h.onInstall).toHaveBeenCalledTimes(1);
  });

  it('after a failed download offers to try again, and Esc means «later»', () => {
    const h = renderPrompt(state({ status: 'error', error: 'ECONNRESET' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Не вдалося завантажити');
    expect(screen.getByRole('dialog')).toHaveTextContent('ECONNRESET');
    fireEvent.click(screen.getByRole('button', { name: 'Спробувати ще' }));
    expect(h.onCheck).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(h.onLater).toHaveBeenCalledTimes(1);
  });
});
