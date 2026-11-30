import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ControlsDialog } from '../../src/components/ControlsDialog';
import { I18nProvider } from '../../src/i18n';
import { CONTROLS_KEY, forgetControls, getControls } from '../../src/controls/controls';

function renderDialog(onClose: () => void = vi.fn()) {
  render(
    <I18nProvider>
      <ControlsDialog open onClose={onClose} />
    </I18nProvider>
  );
  return onClose;
}

const row = (id: string) => document.querySelector(`[data-action="${id}"]`) as HTMLElement;

beforeEach(() => {
  localStorage.setItem('ovid_locale', 'uk');
  localStorage.removeItem(CONTROLS_KEY);
  forgetControls();
});

afterEach(() => {
  cleanup();
  localStorage.removeItem(CONTROLS_KEY);
  forgetControls();
});

describe('ControlsDialog', () => {
  it('lists every reading action with its keys, and the look-around options with no turning by default', () => {
    renderDialog();
    expect(screen.getByRole('dialog', { name: /НАЛАШТУВАННЯ/ })).toBeInTheDocument();
    expect(row('flipNext')).toHaveTextContent('→');
    expect(row('flipNext')).toHaveTextContent('Пробіл');
    expect(row('notes')).toHaveTextContent('Ctrl+E');
    expect(row('toolEraser')).toHaveTextContent('E');
    expect(row('lookAround')).toHaveTextContent('Shift');
    expect(screen.getByRole('radio', { name: 'Утримувати' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Вмикає огляд' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Лише зсув (x, y)' })).toHaveAttribute('aria-checked', 'true');
  });

  it('records a new key, takes it from the action that had it and says so; Esc only cancels the recording', () => {
    const onClose = renderDialog();
    fireEvent.click(within(row('contents')).getByRole('button', { name: /Зміст: T/ }));
    expect(row('contents')).toHaveTextContent('Натисніть клавішу…');
    fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(row('contents')).toHaveTextContent('T');

    fireEvent.click(within(row('contents')).getByRole('button', { name: /Зміст: T/ }));
    fireEvent.keyDown(window, { key: 'b', code: 'KeyB' });
    expect(getControls().bindings.contents).toEqual([{ code: 'KeyB' }]);
    expect(getControls().bindings.bookmark).toEqual([]);
    expect(screen.getByRole('status')).toHaveTextContent('B забрано в «Закладка»');
    expect(JSON.parse(localStorage.getItem(CONTROLS_KEY)!).bindings.contents).toEqual([{ code: 'KeyB' }]);
  });

  it('refuses reserved keys, and lets only a held action take a lone modifier', () => {
    renderDialog();
    fireEvent.click(within(row('bookmark')).getByRole('button', { name: /Закладка: B/ }));
    fireEvent.keyDown(window, { key: 'F1', code: 'F1' });
    expect(screen.getByRole('status')).toHaveTextContent('F1 не можна призначити');
    expect(getControls().bindings.bookmark).toEqual([{ code: 'KeyB' }]);

    // закладці сам Ctrl не призначається — чекаємо основну клавішу
    fireEvent.click(within(row('bookmark')).getByRole('button', { name: /Закладка: B/ }));
    fireEvent.keyDown(window, { key: 'Control', code: 'ControlLeft', ctrlKey: true });
    fireEvent.keyUp(window, { key: 'Control', code: 'ControlLeft' });
    expect(getControls().bindings.bookmark).toEqual([{ code: 'KeyB' }]);
    fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' });

    // огляду — можна: його тримають
    fireEvent.click(within(row('lookAround')).getByRole('button', { name: /Огляд книжки: Shift/ }));
    fireEvent.keyDown(window, { key: 'Control', code: 'ControlLeft', ctrlKey: true });
    fireEvent.keyUp(window, { key: 'Control', code: 'ControlLeft' });
    expect(getControls().bindings.lookAround).toEqual([{ code: 'Control' }]);
  });

  it('adds a second key, clears one, switches hold/toggle, the wheel and turning, and resets everything', () => {
    renderDialog();
    fireEvent.click(within(row('bookmark')).getByRole('button', { name: /додати клавішу/ }));
    fireEvent.keyDown(window, { key: 'k', code: 'KeyK', ctrlKey: true });
    expect(getControls().bindings.bookmark).toEqual([{ code: 'KeyB' }, { code: 'KeyK', ctrl: true }]);
    fireEvent.click(within(row('bookmark')).getByRole('button', { name: 'Прибрати B' }));
    expect(getControls().bindings.bookmark).toEqual([{ code: 'KeyK', ctrl: true }]);

    fireEvent.click(screen.getByRole('radio', { name: 'Перемикати' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Нічого не робить' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Зсув і поворот' }));
    expect(getControls()).toMatchObject({ lookMode: 'toggle', lookWheel: false, lookRotate: true });

    fireEvent.click(screen.getByRole('button', { name: 'Скинути до типових' }));
    expect(getControls().bindings.bookmark).toEqual([{ code: 'KeyB' }]);
    expect(getControls()).toMatchObject({ lookMode: 'hold', lookWheel: true, lookRotate: false });
  });

  it('keeps keys away from the book behind it and closes on Esc', () => {
    const onClose = renderDialog();
    const onWindowKey = vi.fn();
    window.addEventListener('keydown', onWindowKey);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowRight', code: 'ArrowRight' });
    expect(onWindowKey).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape', code: 'Escape' });
    window.removeEventListener('keydown', onWindowKey);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
