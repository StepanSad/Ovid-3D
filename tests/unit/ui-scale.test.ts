import { describe, expect, it } from 'vitest';
import { RULE_LINE_PX, RULE_PX, computeUiScale, drawerRows, resetZoomProbe, screenRect, sheetRows, startUiScale } from '../../src/uiScale';

describe('sheet scale', () => {
  it('leaves the sheets as they are in the window they were laid out for, and never shrinks them', () => {
    expect(computeUiScale(1280, 800)).toBe(1);
    expect(computeUiScale(1024, 640)).toBe(1);
    expect(computeUiScale(0, 0)).toBe(1);
  });

  it('grows them with the window: a 1440p screen gets sheets 1.75 times larger', () => {
    expect(computeUiScale(2560, 1392)).toBe(1.75);
    expect(computeUiScale(1920, 1040)).toBe(1.25);
  });

  it('keeps the ruled lines and the text baselines on whole pixels, so the lines stay sharp', () => {
    for (const [w, h] of [
      [1920, 1040],
      [2560, 1392],
      [1600, 900],
      [3840, 2100],
      [1366, 728],
    ]) {
      const s = computeUiScale(w, h);
      for (const px of [RULE_PX, RULE_LINE_PX]) expect(Number.isInteger(px * s)).toBe(true);
    }
  });

  it('does not outgrow a narrow window and stops at twice the size', () => {
    expect(computeUiScale(1150, 1600)).toBe(1);
    expect(computeUiScale(6000, 4000)).toBe(2);
  });

  it('fits a whole number of ruled lines into the window, never fewer than a small sheet', () => {
    // 2560×1392 at 1.75: a line is 49 px, (1392 − 68) / 49 = 27.0…
    expect(sheetRows(1392, 1.75)).toBe(27);
    expect(sheetRows(800, 1)).toBe(26);
    expect(sheetRows(1392, 1.75) * RULE_PX * 1.75).toBeLessThanOrEqual(1392 - 68);
    expect(sheetRows(200, 1)).toBe(8);
  });

  it('gives the reading drawers whole lines between the back button and the dock', () => {
    // (1392 − 190) / 49 = 24.5…
    expect(drawerRows(1392, 1.75)).toBe(24);
    expect(drawerRows(800, 1)).toBe(21);
    expect(drawerRows(300, 1)).toBe(6);
  });

  it('puts the scale and the line counts on the page and follows the window size', () => {
    const stop = startUiScale(window);
    const style = document.documentElement.style;
    const scale = computeUiScale(window.innerWidth, window.innerHeight);
    expect(style.getPropertyValue('--ui-scale')).toBe(String(scale));
    expect(style.getPropertyValue('--ui-sheet-rows')).toBe(String(sheetRows(window.innerHeight, scale)));
    expect(style.getPropertyValue('--ui-drawer-rows')).toBe(String(drawerRows(window.innerHeight, scale)));
    stop();
  });

  it('reads an element’s place on screen as it is where the browser already accounts for zoom', () => {
    resetZoomProbe();
    const el = document.createElement('div');
    document.body.appendChild(el);
    // jsdom не має розмітки: прямокутник лишається, як його віддав браузер
    expect(screenRect(el)).toEqual(el.getBoundingClientRect());
    el.remove();
  });
});
