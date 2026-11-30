import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ShortcutsDialog } from '../../src/components/shortcuts/ShortcutsDialog';
import { ALL_SHORTCUTS, SHORTCUT_GROUPS } from '../../src/components/shortcuts/shortcutList';
import { I18nProvider } from '../../src/i18n';
import { en } from '../../src/i18n/en';
import { uk } from '../../src/i18n/uk';
import { CONTROLS_KEY, assignBinding, defaultControls, forgetControls, guideKeys, setControls } from '../../src/controls/controls';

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
  localStorage.removeItem(CONTROLS_KEY);
  forgetControls();
});

afterEach(() => {
  cleanup();
  localStorage.removeItem(CONTROLS_KEY);
  forgetControls();
});

describe('shortcut list', () => {
  it('has a title and a description for every action in both languages, and nothing extra', () => {
    const ids = ALL_SHORTCUTS.map((s) => s.id).sort();
    expect(new Set(ids).size).toBe(ids.length);
    for (const messages of [uk, en]) {
      expect(Object.keys(messages.shortcuts.items).sort()).toEqual(ids);
      const keys = guideKeys(defaultControls(), messages.shortcuts.keySpace, messages.shortcuts.unassigned);
      for (const id of ids) {
        expect(messages.shortcuts.items[id].title.trim()).not.toBe('');
        const desc = messages.shortcuts.items[id].desc;
        expect((typeof desc === 'function' ? desc(keys) : desc).trim()).not.toBe('');
      }
      for (const group of SHORTCUT_GROUPS) expect(messages.shortcuts.groups[group.id].trim()).not.toBe('');
    }
  });
});

describe('ShortcutsDialog', () => {
  it('shows your own keys once you reassign them: in the list, in the description and in the scene', () => {
    setControls({ ...assignBinding(defaultControls(), 'bookmark', 0, { code: 'KeyK' }).controls, lookMode: 'toggle', lookWheel: false });
    renderDialog();
    const dialog = screen.getByRole('dialog');
    const bookmark = screen.getByRole('option', { name: /Закладка/ });
    expect(bookmark).toHaveTextContent('K');
    expect(bookmark).not.toHaveTextContent('B');
    fireEvent.click(bookmark);
    expect(dialog.querySelector('.kd-d-bookmark .kd-inputs')).toHaveTextContent('K');

    const look = screen.getByRole('option', { name: /Огляд книжки/ });
    expect(look).toHaveTextContent('Shift');
    expect(look).not.toHaveTextContent('клік колесом');
    fireEvent.click(look);
    expect(dialog.querySelector('.shortcuts-caption-desc')).toHaveTextContent('Натисніть Shift');
    expect(dialog.querySelector('.shortcuts-caption-desc')).not.toHaveTextContent('повертається');
  });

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
    expect(screen.getByRole('option', { name: /Нотатки в книжці/ })).toHaveAttribute('aria-selected', 'true');
    expect(dialog.querySelector('.kd-d-noteslist .kd-note-row--pick')).not.toBeNull();
    fireEvent.keyDown(dialog, { key: 'ArrowUp' });
    expect(screen.getByRole('option', { name: /Скасувати позначку/ })).toHaveAttribute('aria-selected', 'true');
    expect(dialog.querySelector('.kd-d-undonote')).not.toBeNull();
    fireEvent.keyDown(dialog, { key: 'ArrowUp' });
    expect(screen.getByRole('option', { name: /Нотатки на сторінці/ })).toHaveAttribute('aria-selected', 'true');
    expect(dialog.querySelector('.kd-d-notes .kd-pen')).not.toBeNull();
    fireEvent.keyDown(dialog, { key: 'ArrowUp' });
    expect(screen.getByRole('option', { name: /Закладка/ })).toHaveAttribute('aria-selected', 'true');
    expect(dialog.querySelector('.kd-d-bookmark')).not.toBeNull();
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
