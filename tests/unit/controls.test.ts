import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ALL_ACTIONS,
  CONTROLS_KEY,
  DEFAULT_CONTROLS,
  actionLabel,
  assignBinding,
  bindingFromKeyDown,
  bindingLabel,
  bindingParts,
  clearBinding,
  defaultControls,
  forgetControls,
  getControls,
  guideKeys,
  isAction,
  isReserved,
  keyName,
  matchesBinding,
  modifierBinding,
  parseControls,
  releasesBinding,
  serializeControls,
  setControls,
  subscribeControls,
  type KeyPress,
} from '../../src/controls/controls';

const press = (code: string, key: string, mods: Partial<KeyPress> = {}): KeyPress => ({
  code,
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

describe('controls: matching keys', () => {
  it('keeps the old keys by default', () => {
    const c = defaultControls();
    expect(isAction(press('ArrowRight', 'ArrowRight'), 'flipNext', c)).toBe(true);
    expect(isAction(press('Space', ' '), 'flipNext', c)).toBe(true);
    expect(isAction(press('KeyF', 'f', { ctrlKey: true }), 'search', c)).toBe(true);
    // фізична клавіша: в українській розкладці B друкує «и», але це та сама клавіша
    expect(isAction(press('KeyB', 'и'), 'bookmark', c)).toBe(true);
    expect(isAction(press('ShiftLeft', 'Shift', { shiftKey: true }), 'lookAround', c)).toBe(true);
    expect(isAction(press('ShiftRight', 'Shift', { shiftKey: true }), 'lookAround', c)).toBe(true);
  });

  it('wants the modifiers exactly: Ctrl+E is notes, E alone is the eraser, Shift+B is not a bookmark', () => {
    const c = defaultControls();
    expect(isAction(press('KeyE', 'e', { ctrlKey: true }), 'notes', c)).toBe(true);
    expect(isAction(press('KeyE', 'e'), 'notes', c)).toBe(false);
    expect(isAction(press('KeyE', 'e'), 'toolEraser', c)).toBe(true);
    expect(isAction(press('KeyB', 'B', { shiftKey: true }), 'bookmark', c)).toBe(false);
    // ⌘ на Mac рахується як Ctrl
    expect(matchesBinding(press('KeyF', 'f', { metaKey: true }), { code: 'KeyF', ctrl: true })).toBe(true);
  });

  it('has no key twice among the defaults', () => {
    const all = ALL_ACTIONS.flatMap((id) => DEFAULT_CONTROLS.bindings[id].map((b) => bindingLabel(b)));
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('controls: names for hints', () => {
  it('names keys the way a keyboard shows them', () => {
    expect(keyName('KeyB')).toBe('B');
    expect(keyName('Digit7')).toBe('7');
    expect(keyName('Numpad5')).toBe('Num 5');
    expect(keyName('ArrowRight')).toBe('→');
    expect(keyName('Space', 'Пробіл')).toBe('Пробіл');
    expect(keyName('F4')).toBe('F4');
    expect(bindingParts({ code: 'KeyE', ctrl: true })).toEqual(['Ctrl', 'E']);
    expect(bindingLabel({ code: 'KeyK', ctrl: true, shift: true })).toBe('Ctrl+Shift+K');
    expect(bindingLabel({ code: 'Shift' })).toBe('Shift');
    expect(actionLabel(defaultControls(), 'notes')).toBe('Ctrl+E');
    expect(actionLabel(clearBinding(defaultControls(), 'notes', 0), 'notes')).toBe('');
  });
});

describe('controls: assigning', () => {
  it('takes a key away from the action that had it', () => {
    const { controls, displaced } = assignBinding(defaultControls(), 'contents', 0, { code: 'KeyB' });
    expect(displaced).toBe('bookmark');
    expect(controls.bindings.contents).toEqual([{ code: 'KeyB' }]);
    expect(controls.bindings.bookmark).toEqual([]);
  });

  it('fills the second slot, replaces the first, and never repeats a key in one action', () => {
    let c = assignBinding(defaultControls(), 'bookmark', 1, { code: 'KeyK' }).controls;
    expect(c.bindings.bookmark).toEqual([{ code: 'KeyB' }, { code: 'KeyK' }]);
    c = assignBinding(c, 'bookmark', 0, { code: 'KeyJ' }).controls;
    expect(c.bindings.bookmark).toEqual([{ code: 'KeyJ' }, { code: 'KeyK' }]);
    c = assignBinding(c, 'bookmark', 1, { code: 'KeyJ' }).controls;
    expect(c.bindings.bookmark).toEqual([{ code: 'KeyJ' }]);
    expect(clearBinding(c, 'bookmark', 0).bindings.bookmark).toEqual([]);
  });

  it('records a pressed key with its modifiers, and a lone modifier only on purpose', () => {
    expect(bindingFromKeyDown(press('KeyK', 'k', { ctrlKey: true, shiftKey: true }))).toEqual({ code: 'KeyK', ctrl: true, shift: true });
    expect(bindingFromKeyDown(press('ShiftLeft', 'Shift', { shiftKey: true }))).toBeNull();
    expect(bindingFromKeyDown(press('MetaLeft', 'Meta', { metaKey: true }))).toBeNull();
    expect(modifierBinding(press('ControlLeft', 'Control', { ctrlKey: true }))).toEqual({ code: 'Control' });
    expect(modifierBinding(press('KeyK', 'k'))).toBeNull();
    expect(isReserved({ code: 'Escape' })).toBe(true);
    expect(isReserved({ code: 'F1' })).toBe(true);
    expect(isReserved({ code: 'KeyK' })).toBe(false);
  });
});

describe('controls: holding a key', () => {
  it('lets go when any part of a held combo is released, in whatever order', () => {
    const combo = { code: 'KeyG', ctrl: true };
    expect(releasesBinding(press('KeyG', 'g'), combo)).toBe(true);
    expect(releasesBinding(press('ControlLeft', 'Control'), combo)).toBe(true);
    expect(releasesBinding(press('KeyH', 'h'), combo)).toBe(false);
    expect(releasesBinding(press('ShiftRight', 'Shift'), { code: 'Shift' })).toBe(true);
    expect(releasesBinding(press('ControlLeft', 'Control'), { code: 'Shift' })).toBe(false);
  });

  it('describes the keys for the guide, with «no key» for what was cleared', () => {
    const c = clearBinding({ ...defaultControls(), lookMode: 'toggle' }, 'undoNote', 0);
    const k = guideKeys(c, 'Пробіл', 'без клавіші');
    expect(k.flipNext).toBe('→ / Пробіл');
    expect(k.notes).toBe('Ctrl+E');
    expect(k.undoNote).toBe('без клавіші');
    expect(k.lookToggle).toBe(true);
    expect(k.lookWheel).toBe(true);
    expect(k.lookRotate).toBe(false);
  });
});

describe('controls: storage', () => {
  beforeEach(() => {
    localStorage.removeItem(CONTROLS_KEY);
    forgetControls();
  });
  afterEach(() => {
    localStorage.removeItem(CONTROLS_KEY);
    forgetControls();
  });

  it('round-trips, keeps a deliberately cleared key and fills what is missing with defaults', () => {
    const c = clearBinding(assignBinding(defaultControls(), 'bookmark', 0, { code: 'KeyK' }).controls, 'dockHide', 0);
    const back = parseControls(serializeControls({ ...c, lookMode: 'toggle', lookRotate: true }));
    expect(back.bindings.bookmark).toEqual([{ code: 'KeyK' }]);
    expect(back.bindings.dockHide).toEqual([]);
    expect(back.lookMode).toBe('toggle');
    expect(back.lookRotate).toBe(true);

    const partial = parseControls(JSON.stringify({ bindings: { bookmark: [{ code: 'KeyK' }, { nope: 1 }] } }));
    expect(partial.bindings.bookmark).toEqual([{ code: 'KeyK' }]);
    expect(partial.bindings.flipNext).toEqual(DEFAULT_CONTROLS.bindings.flipNext);
    expect(partial.lookRotate).toBe(false);
    expect(parseControls('{зламано').bindings).toEqual(DEFAULT_CONTROLS.bindings);
  });

  it('saves to localStorage and tells subscribers', () => {
    const listener = vi.fn();
    const stop = subscribeControls(listener);
    const next = { ...getControls(), lookRotate: true };
    setControls(next);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(getControls()).toBe(next);
    forgetControls();
    expect(getControls().lookRotate).toBe(true);
    stop();
  });

  it('rotation is off by default: only moving the book along x and y', () => {
    expect(getControls().lookRotate).toBe(false);
    expect(getControls().lookMode).toBe('hold');
    expect(getControls().lookWheel).toBe(true);
  });
});
