import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ShortcutsDialog } from '../../src/components/shortcuts/ShortcutsDialog';
import { ALL_SHORTCUTS, SHORTCUT_GROUPS } from '../../src/components/shortcuts/shortcutList';
import { I18nProvider } from '../../src/i18n';
import { en } from '../../src/i18n/en';
import { uk } from '../../src/i18n/uk';

function renderDialog(onClose: () => void = vi.fn()) {
  render(
    <I18nProvider>
      <ShortcutsDialog open onClose={onClose} />
    </I18nProvider>
  );
  return onClose;
}

beforeEach(() => {
  localStorage.setItem('ovid_locale', 'uk');
});

afterEach(() => {
  cleanup();
});

describe('shortcut list', () => {
  it('has a title and a description for every action in both languages, and nothing extra', () => {
    const ids = ALL_SHORTCUTS.map((s) => s.id).sort();
    expect(new Set(ids).size).toBe(ids.length);
    for (const messages of [uk, en]) {
      expect(Object.keys(messages.shortcuts.items).sort()).toEqual(ids);
      for (const id of ids) {
        expect(messages.shortcuts.items[id].title.trim()).not.toBe('');
        expect(messages.shortcuts.items[id].desc.trim()).not.toBe('');
      }
      for (const group of SHORTCUT_GROUPS) expect(messages.shortcuts.groups[group.id].trim()).not.toBe('');
    }
  });
});

describe('ShortcutsDialog', () => {
  it('shows the first action, switches on click and with the arrow keys', () => {
    renderDialog();
    const dialog = screen.getByRole('dialog');
    expect(screen.getByRole('option', { name: /Наступна сторінка/ })).toHaveAttribute('aria-selected', 'true');
    expect(dialog).toHaveTextContent('Сторінка перегортається вперед');

    fireEvent.click(screen.getByRole('option', { name: /Пошук у книжці/ }));
    expect(screen.getByRole('option', { name: /Пошук у книжці/ })).toHaveAttribute('aria-selected', 'true');
    expect(dialog.querySelector('.kd-d-search')).not.toBeNull();

    fireEvent.keyDown(dialog, { key: 'ArrowDown' });
    expect(screen.getByRole('option', { name: /Наступний чи попередній збіг/ })).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(dialog, { key: 'ArrowUp' });
    fireEvent.keyDown(dialog, { key: 'ArrowUp' });
    expect(screen.getByRole('option', { name: /Зміст і назад/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('labels the keys: the space bar in the interface language, mouse actions in words', () => {
    renderDialog();
    expect(screen.getByRole('option', { name: /Наступна сторінка/ })).toHaveTextContent('Пробіл');
    expect(screen.getByRole('option', { name: /Розтягнути шафу/ })).toHaveTextContent('затиснути+тягнути');
  });

  it('closes on Escape and on a real click beside the sheet, not when a press inside ends on the backdrop', () => {
    const onClose = renderDialog();
    const overlay = screen.getByRole('dialog').parentElement as HTMLElement;

    fireEvent.mouseDown(screen.getByRole('option', { name: /Пошук у книжці/ }));
    fireEvent.click(overlay);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.mouseDown(overlay);
    fireEvent.click(overlay);
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('closes on F1 and keeps reading keys from reaching the book behind it', () => {
    const onClose = renderDialog();
    const dialog = screen.getByRole('dialog');
    const behind = vi.fn();
    window.addEventListener('keydown', behind);
    try {
      fireEvent.keyDown(dialog, { key: 'ArrowRight' });
      fireEvent.keyDown(dialog, { key: ' ' });
      fireEvent.keyDown(dialog, { key: 'ArrowDown' });
      expect(behind).not.toHaveBeenCalled();

      fireEvent.keyDown(dialog, { key: 'F1' });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(behind).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', behind);
    }
  });
});
