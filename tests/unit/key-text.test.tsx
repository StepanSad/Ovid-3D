import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { KeyText, keyParts, markKey, plainKeyText } from '../../src/components/shortcuts/keyText';
import { DEFAULT_CONTROLS, guideKeys } from '../../src/controls/controls';

afterEach(() => cleanup());

describe('keys inside a description', () => {
  it('splits a combination into keys, but keeps a lone «+» as one key', () => {
    expect(keyParts('Ctrl+E')).toEqual(['Ctrl', 'E']);
    expect(keyParts('Ctrl+Shift+Z')).toEqual(['Ctrl', 'Shift', 'Z']);
    expect(keyParts('+')).toEqual(['+']);
    expect(keyParts('Ctrl++')).toEqual(['Ctrl++']);
    expect(keyParts('⋮')).toEqual(['⋮']);
  });

  it('shows marked keys as key caps and leaves the rest of the sentence as it is', () => {
    const { container } = render(<KeyText text="[B] або [⋮] вкладає закладку; [Ctrl+Z] скасовує." />);
    const caps = [...container.querySelectorAll('kbd.sc-key.sc-key--inline')].map((k) => k.textContent);
    expect(caps).toEqual(['B', '⋮', 'Ctrl', 'Z']);
    expect(container.textContent).toBe('B або ⋮ вкладає закладку; Ctrl+Z скасовує.');
  });

  it('leaves text without marks untouched', () => {
    const { container } = render(<KeyText text="Сторінка перегортається вперед." />);
    expect(container.querySelector('kbd')).toBeNull();
    expect(container.textContent).toBe('Сторінка перегортається вперед.');
    expect(plainKeyText('[Esc] — закрити')).toBe('Esc — закрити');
  });

  it('marks every key of the guide, but not «no key»', () => {
    const controls = { ...DEFAULT_CONTROLS, bindings: { ...DEFAULT_CONTROLS.bindings, bookmark: [] } };
    const keys = guideKeys(controls, 'Пробіл', 'без клавіші', markKey);
    expect(keys.notes).toBe('[Ctrl+E]');
    expect(keys.flipNext).toBe('[→] / [Пробіл]');
    expect(keys.bookmark).toBe('без клавіші');
    // без позначки — як і раніше, просто підписи
    expect(guideKeys(DEFAULT_CONTROLS, 'Пробіл', 'без клавіші').notes).toBe('Ctrl+E');
  });
});
