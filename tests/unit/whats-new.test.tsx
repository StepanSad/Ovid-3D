import React from 'react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { WhatsNewDialog } from '../../src/components/whatsNew/WhatsNewDialog';
import { WHATS_NEW, WHATS_NEW_VERSION, whatsNewOnStart } from '../../src/components/whatsNew/whatsNew';
import { I18nProvider } from '../../src/i18n';
import { en } from '../../src/i18n/en';
import { uk } from '../../src/i18n/uk';

const parse = (v: string) => v.split('.').map((n) => Number(n));
const notNewer = (a: string, b: string) => {
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i];
  return true;
};

beforeEach(() => {
  localStorage.setItem('ovid_locale', 'uk');
});

afterEach(() => {
  cleanup();
});

describe('what is new: when to show it', () => {
  it('shows once to someone who already has books, and remembers the version', () => {
    expect(whatsNewOnStart(null, true)).toEqual({ show: true, markSeen: true });
    expect(whatsNewOnStart('1.2.0', true)).toEqual({ show: true, markSeen: true });
    expect(whatsNewOnStart(WHATS_NEW_VERSION, true)).toEqual({ show: false, markSeen: false });
  });

  it('does not greet a brand-new user with it, but still marks it seen so it never pops up later', () => {
    expect(whatsNewOnStart(null, false)).toEqual({ show: false, markSeen: true });
  });

  it('is never ahead of the app version', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
    expect(notNewer(WHATS_NEW_VERSION, pkg.version)).toBe(true);
  });

  it('has a title and a description for every change in both languages', () => {
    const ids = WHATS_NEW.flatMap((g) => g.items.map((i) => i.id)).sort();
    for (const messages of [uk, en]) {
      expect(Object.keys(messages.whatsNew.items).sort()).toEqual(ids);
      for (const id of ids) {
        expect(messages.whatsNew.items[id].title.trim()).not.toBe('');
        expect(messages.whatsNew.items[id].desc.trim()).not.toBe('');
      }
    }
  });
});

describe('WhatsNewDialog', () => {
  it('lists the changes with badges, shows the first one and closes with «Зрозуміло»', () => {
    const onClose = vi.fn();
    render(
      <I18nProvider>
        <WhatsNewDialog open onClose={onClose} />
      </I18nProvider>
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent(`ВЕРСІЯ ${WHATS_NEW_VERSION}`);
    expect(screen.getByRole('option', { name: /Пошук у книжці/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByText('нове').length).toBeGreaterThan(0);
    expect(screen.getAllByText('виправлено').length).toBeGreaterThan(0);
    expect(dialog.querySelector('.kd-d-search')).not.toBeNull();

    fireEvent.click(screen.getByRole('option', { name: /Тема «сталь»/ }));
    expect(dialog.querySelector('.kd-d-steel')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Зрозуміло' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
