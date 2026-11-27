import { describe, expect, it, vi } from 'vitest';

vi.mock('epubjs', () => ({ default: () => ({}) }));
vi.mock('../../src/db', () => ({ db: {} }));

import { hyphenateSync as hyphenateUk } from 'hyphen/uk';
import { breakOptimal } from '../../src/components/shelf3d/useBookPages';

// Моноширинна «міра»: достатньо для перевірки логіки розбиття
const measure = (s: string) => s.length * 12;
const hyphenate = (word: string) => {
  const parts = hyphenateUk(word, { hyphenChar: '­' }).split('­');
  const cuts: number[] = [];
  let pos = 0;
  for (let i = 0; i < parts.length - 1; i++) {
    pos += parts[i].length;
    cuts.push(pos);
  }
  return cuts;
};

const PARAGRAPHS = [
  'Моє перо починає тремтіти, а затим випадає з рук, хоч я й міцно його тримаю, і залишає хвилясту чорнильну ляпку на папері Федврена. Я зіпсував ще один аркуш доброго матеріалу і, здається, марно. Цікаво, чи вдасться мені написати цю історію.',
  'Про першого короля також не збереглося майже нічого, окрім імені та ексцентричних легенд. Ім’я його було досить просте — Тейкер Завойовник. Напевне, через це ім’я в його династії з’явилася традиція називати доньок та синів словами, які відображали їхнє життя й існування.',
  'Історію Шістьох герцогств не можна писати без історії Провісників її панівної династії. Початок її сягає часів, які настали задовго до заснування Першого герцогства. І якщо ми вже згадали за нього, то варт обов’язково розповісти про острів’ян-піратів, які грабували населення на берегах з більш помірним і м’якшим кліматом, аніж на зледенілих берегах Зовнішніх островів.',
];

describe('breakOptimal', () => {
  it.each(PARAGRAPHS)('does not leave a lone short word on a line mid-paragraph: %s', (text) => {
    const width = 760;
    const lines = breakOptimal(text.split(' '), width - 34, width, measure, hyphenate as any);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines.slice(0, -1)) {
      // Кожен рядок, крім останнього, займає щонайменше 70% ширини
      expect(measure(line)).toBeGreaterThan(width * 0.7);
    }
  });

  it('keeps every word in order', () => {
    const text = PARAGRAPHS[0];
    const lines = breakOptimal(text.split(' '), 726, 760, measure, hyphenate as any);
    const rejoined = lines.map((l) => l.replace(/-$/, '\u0000')).join(' ').replace(/\u0000 /g, '');
    expect(rejoined).toBe(text);
  });
});
