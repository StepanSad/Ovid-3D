// Маленькі сцени-цикли для довідки «Клавіші й жести»: як у переліку прийомів у грі — натискається клавіша (чи
// рухається миша), і одразу видно, що відбувається. Усе на CSS (Shortcuts.css), без відео й зовнішніх файлів.
import React from 'react';
import type { MouseAction, ShortcutId } from './shortcutList';

type CSSVars = React.CSSProperties & Record<`--${string}`, string | number>;

/** Сцени довідки клавіш і ще дві — для «Що нового» (тема «сталь», картка книжки) */
export type DemoId = ShortcutId | 'steel' | 'editCard';

export interface DemoTexts {
  /** Підписи стрічки на книжці: «ЗМІСТ» і «↩ НАЗАД» */
  tocLabel: string;
  backLabel: string;
  /** Слово, яке «шукають», назва, яку «пишуть» на табличці, і назва книжки в картці */
  sampleSearch: string;
  sampleLabel: string;
  sampleTitle: string;
  mouse: Record<MouseAction, string>;
}

function Stage({ loop, name, children }: { loop: number; name: string; children: React.ReactNode }) {
  return (
    <div className={`kd-stage kd-d-${name}`} style={{ '--loop': `${loop}s` } as CSSVars} aria-hidden="true">
      {children}
    </div>
  );
}

const Text = ({ variant }: { variant?: 'chapter' | 'figure' }) => (
  <i className={variant ? `kd-text kd-text--${variant}` : 'kd-text'} />
);

function Book({ left, right, children }: { left?: 'chapter' | 'figure'; right?: 'chapter' | 'figure'; children?: React.ReactNode }) {
  return (
    <div className="kd-book">
      <div className="kd-cover" />
      <div className="kd-page kd-page--l">
        <Text variant={left} />
      </div>
      <div className="kd-page kd-page--r">
        <Text variant={right} />
      </div>
      {children}
    </div>
  );
}

/** Аркуш, що перегортається: передня половина стискається до корінця, задня розгортається з іншого боку */
const Turn = ({ dir }: { dir: 'next' | 'prev' }) => (
  <>
    <div className={`kd-turn kd-turn--front kd-turn--${dir}`}>
      <Text />
    </div>
    <div className={`kd-turn kd-turn--back kd-turn--${dir}`}>
      <Text />
    </div>
  </>
);

interface Press {
  keys: string[];
  /** Коли натиснуто — частка циклу */
  at: number;
  /** Натискається двічі за цикл (зміст, повний екран) */
  twice?: boolean;
}

function Inputs({ presses, mouse }: { presses?: Press[]; mouse?: { label: string; wheel?: boolean } }) {
  return (
    <div className="kd-inputs">
      {presses?.map((p, i) => (
        <span key={i} className="kd-combo">
          {p.keys.map((key, j) => (
            <React.Fragment key={j}>
              {j > 0 && <span className="kd-plus">+</span>}
              <kbd className={p.twice ? 'kd-key kd-key--live kd-key--twice' : 'kd-key kd-key--live'} style={{ '--at': p.at } as CSSVars}>
                {key}
              </kbd>
            </React.Fragment>
          ))}
        </span>
      ))}
      {mouse && (
        <span className="kd-mouse-chip">
          <MouseIcon wheel={mouse.wheel} />
          {mouse.label}
        </span>
      )}
    </div>
  );
}

export function MouseIcon({ wheel }: { wheel?: boolean }) {
  return (
    <svg className="kd-mouse" viewBox="0 0 16 22" width="12" height="17" aria-hidden="true">
      <rect x="1" y="1" width="14" height="20" rx="7" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <line x1="8" y1="1.5" x2="8" y2="8" stroke="currentColor" strokeWidth="1.2" />
      {wheel && <rect className="kd-wheel" x="6.4" y="3.6" width="3.2" height="4.6" rx="1.6" fill="currentColor" />}
    </svg>
  );
}

const Cursor = () => (
  <svg className="kd-cursor" viewBox="0 0 14 20" width="14" height="20" aria-hidden="true">
    <path d="M1 1v15.2l4-3.9 2.9 6.6 3-1.3-2.9-6.5h5.6z" fill="#fff" stroke="#1a120c" strokeWidth="1.2" strokeLinejoin="round" />
  </svg>
);

/** Кільце утримання, як на полиці */
const Ring = () => (
  <svg className="kd-ring" viewBox="0 0 26 26" width="26" height="26" aria-hidden="true">
    <circle className="kd-ring-track" cx="13" cy="13" r="9" />
    <circle className="kd-ring-fill" cx="13" cy="13" r="9" />
  </svg>
);

type Spine = readonly [width: number, height: number, color: string];
const ROW_1: Spine[] = [
  [8, 38, '#7a2e22'],
  [10, 42, '#2c4a6b'],
  [9, 36, '#3e5a3a'],
  [12, 44, '#8a6a2a'],
  [8, 40, '#4a3a5e'],
  [10, 38, '#6b2f3c'],
  [9, 42, '#2e5560'],
];
const ROW_2: Spine[] = [
  [10, 40, '#5b3b6b'],
  [8, 36, '#355a45'],
  [11, 42, '#7d3a2a'],
  [9, 38, '#2f4566'],
];

/** Міні-шафа: дві полиці з корінцями. Місце для «дірки» в першому ряду — для книжки, що переїде. */
function Case({ hole, steel, children }: { hole?: boolean; steel?: boolean; children?: React.ReactNode }) {
  const row1: (Spine | null)[] = hole ? [...ROW_1.slice(0, 5), null, ...ROW_1.slice(5)] : ROW_1;
  return (
    <div className={steel ? 'kd-case kd-case--steel' : 'kd-case'}>
      <div className="kd-case-back" />
      <div className="kd-case-top" />
      <div className="kd-case-board kd-case-board--1" />
      <div className="kd-case-board kd-case-board--2" />
      <div className="kd-case-side kd-case-side--l" />
      <div className="kd-case-side kd-case-side--r" />
      <div className="kd-row kd-row--1">
        {row1.map((s, i) =>
          s ? <i key={i} className="kd-spine" style={{ width: s[0], height: s[1], background: s[2] }} /> : <i key={i} className="kd-spine-gap" />
        )}
      </div>
      <div className="kd-row kd-row--2">
        {ROW_2.map((s, i) => (
          <i key={i} className="kd-spine" style={{ width: s[0], height: s[1], background: s[2] }} />
        ))}
      </div>
      {children}
    </div>
  );
}

/** Хромована рама «сталі»: поперечки вздовж дошок, стійки по стінках, кульки на стиках (координати шафи) */
function ChromeFrame() {
  const rails = [4, 65, 123];
  const posts = [4, 208];
  return (
    <>
      {rails.map((y) => (
        <i key={`r${y}`} className="kd-chrome kd-chrome-rail" style={{ top: y - 2 }} />
      ))}
      {posts.map((x) => (
        <i key={`p${x}`} className="kd-chrome kd-chrome-post" style={{ left: x - 2 }} />
      ))}
      {posts.flatMap((x) =>
        rails.map((y) => <i key={`b${x}-${y}`} className="kd-chrome-ball" style={{ left: x - 4, top: y - 4 }} />)
      )}
    </>
  );
}

function demoFor(id: DemoId, tx: DemoTexts): React.ReactNode {
  switch (id) {
    case 'steel':
      return (
        <Stage loop={4.4} name="steel">
          <Case steel>
            <ChromeFrame />
          </Case>
        </Stage>
      );
    case 'editCard':
      return (
        <Stage loop={4.4} name="editcard">
          <Case />
          <div className="kd-card">
            <i className="kd-card-print" />
            <span className="kd-field">
              <span className="kd-field-text">
                <i className="kd-selection" />
                {tx.sampleTitle}
              </span>
            </span>
            <i className="kd-card-print kd-card-print--short" />
            <i className="kd-card-swatches" />
            <i className="kd-card-ok">✓</i>
          </div>
          <Cursor />
          <Inputs mouse={{ label: tx.mouse.drag }} />
        </Stage>
      );
    case 'flipNext':
      return (
        <Stage loop={3.2} name="flipnext">
          <Book right="chapter">
            <Turn dir="next" />
          </Book>
          <Inputs presses={[{ keys: ['→'], at: 0.13 }]} />
        </Stage>
      );
    case 'flipPrev':
      return (
        <Stage loop={3.2} name="flipprev">
          <Book left="figure">
            <Turn dir="prev" />
          </Book>
          <Inputs presses={[{ keys: ['←'], at: 0.13 }]} />
        </Stage>
      );
    case 'dragCorner':
      return (
        <Stage loop={3.6} name="dragcorner">
          <Book right="chapter">
            <Turn dir="next" />
          </Book>
          <Cursor />
          <Inputs mouse={{ label: tx.mouse.drag }} />
        </Stage>
      );
    case 'contents':
      return (
        <Stage loop={4.4} name="contents">
          <Book>
            <i className="kd-toc kd-toc--l" />
            <i className="kd-toc kd-toc--r" />
          </Book>
          <div className="kd-ribbon">
            <span className="kd-ribbon-a">{tx.tocLabel}</span>
            <span className="kd-ribbon-b">{tx.backLabel}</span>
          </div>
          <Inputs presses={[{ keys: ['T'], at: 0.08, twice: true }]} />
        </Stage>
      );
    case 'search':
      return (
        <Stage loop={4.6} name="search">
          <Book>
            <i className="kd-mark kd-mark--soft" style={{ left: 112, top: 59, width: 24 }} />
            <i className="kd-mark kd-mark--soft" style={{ left: 24, top: 83, width: 22 }} />
            <i className="kd-mark kd-mark--strong" style={{ left: 130, top: 35, width: 26 }} />
          </Book>
          <div className="kd-panel">
            <i className="kd-panel-title" />
            <span className="kd-panel-input">
              <span className="kd-typed" style={{ '--chars': tx.sampleSearch.length } as CSSVars}>
                {tx.sampleSearch}
              </span>
            </span>
            <i className="kd-panel-row" />
            <i className="kd-panel-row" />
            <i className="kd-panel-row" />
          </div>
          <Inputs presses={[{ keys: ['Ctrl', 'F'], at: 0.03 }]} />
        </Stage>
      );
    case 'searchNext':
      return (
        <Stage loop={4.4} name="searchnext">
          <Book>
            <i className="kd-mark kd-mark--soft" style={{ left: 30, top: 43, width: 26 }} />
            <i className="kd-mark kd-mark--soft" style={{ left: 128, top: 27, width: 26 }} />
            <i className="kd-mark kd-mark--soft" style={{ left: 112, top: 91, width: 24 }} />
            <i className="kd-mark kd-mark--strong kd-mark--a" style={{ left: 30, top: 43, width: 26 }} />
            <i className="kd-mark kd-mark--strong kd-mark--b" style={{ left: 128, top: 27, width: 26 }} />
          </Book>
          <Inputs
            presses={[
              { keys: ['Enter'], at: 0.2 },
              { keys: ['Shift', 'Enter'], at: 0.6 },
            ]}
          />
        </Stage>
      );
    case 'dockToggle':
      return (
        <Stage loop={4.4} name="docktoggle">
          <Book />
          <div className="kd-dock">⋮</div>
          <Inputs
            presses={[
              { keys: ['↓'], at: 0.11 },
              { keys: ['↑'], at: 0.56 },
            ]}
          />
        </Stage>
      );
    case 'zoomBook':
      return (
        <Stage loop={3.8} name="zoombook">
          <Book />
          <Inputs mouse={{ label: tx.mouse.wheel, wheel: true }} />
        </Stage>
      );
    case 'closeBook':
      return (
        <Stage loop={4.4} name="closebook">
          <Case />
          <Book />
          <Inputs presses={[{ keys: ['Esc'], at: 0.09 }]} />
        </Stage>
      );
    case 'zoomShelf':
      return (
        <Stage loop={3.8} name="zoomshelf">
          <Case />
          <Inputs mouse={{ label: tx.mouse.wheel, wheel: true }} />
        </Stage>
      );
    case 'moveBook':
      return (
        <Stage loop={4} name="movebook">
          <Case hole />
          <i className="kd-spine kd-spine--mover" />
          <Cursor />
          <Inputs mouse={{ label: tx.mouse.drag }} />
        </Stage>
      );
    case 'divider':
      return (
        <Stage loop={4.8} name="divider">
          <Case />
          <i className="kd-divider" />
          <Ring />
          <Cursor />
          <Inputs mouse={{ label: tx.mouse.hold }} />
        </Stage>
      );
    case 'stretch':
      return (
        <Stage loop={4.4} name="stretch">
          <Case />
          <Ring />
          <Cursor />
          <Inputs mouse={{ label: `${tx.mouse.hold} + ${tx.mouse.drag}` }} />
        </Stage>
      );
    case 'addBook':
      return (
        <Stage loop={4.2} name="addbook">
          <Case />
          <i className="kd-ghost">+</i>
          <i className="kd-spine kd-spine--new" />
          <Cursor />
          <Inputs mouse={{ label: tx.mouse.click }} />
        </Stage>
      );
    case 'labelSection':
      return (
        <Stage loop={4.8} name="label">
          <Case />
          <span className="kd-plaque">
            <span className="kd-plaque-text">{tx.sampleLabel}</span>
          </span>
          <div className="kd-slip">
            <i className="kd-slip-print" />
            <span className="kd-typed" style={{ '--chars': tx.sampleLabel.length } as CSSVars}>
              {tx.sampleLabel}
            </span>
          </div>
          <Cursor />
          <Inputs mouse={{ label: tx.mouse.click }} presses={[{ keys: ['Enter'], at: 0.54 }]} />
        </Stage>
      );
    case 'help':
      return (
        <Stage loop={4.2} name="help">
          <Case />
          <div className="kd-sheet">
            <i className="kd-sheet-title" />
            {[0, 1, 2, 3, 4].map((i) => (
              <i key={i} className={i === 1 ? 'kd-sheet-row kd-sheet-row--on' : 'kd-sheet-row'} />
            ))}
            <i className="kd-sheet-stage" />
          </div>
          <Inputs presses={[{ keys: ['F1'], at: 0.08 }]} />
        </Stage>
      );
    case 'fullscreen':
      return (
        <Stage loop={4.4} name="fullscreen">
          <div className="kd-window">
            <div className="kd-window-bar">
              <i />
              <i />
              <i />
            </div>
            <Case />
          </div>
          <Inputs presses={[{ keys: ['F11'], at: 0.1, twice: true }]} />
        </Stage>
      );
  }
}

/** Сцена для обраної дії; новий key при зміні дії перезапускає цикл з початку */
export function ShortcutDemo({ id, texts }: { id: DemoId; texts: DemoTexts }) {
  return <React.Fragment key={id}>{demoFor(id, texts)}</React.Fragment>;
}
