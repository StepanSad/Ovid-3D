// Кругле кільце прогресу біля курсора під час затиснення та підказки при наведенні.
import React from 'react';
import { HOLD_DELAY_MS, HOLD_FILL_MS, type HoldKind } from './holdGesture';

export interface RingState {
  /** Новий ключ — нова анімація заповнення. */
  key: number;
  x: number;
  y: number;
  kind: HoldKind;
  phase: 'run' | 'done' | 'fail';
  message?: string;
}

export interface HintState {
  x: number;
  y: number;
  text: string;
}

const R = 17;
const C = 2 * Math.PI * R;

function Glyph({ kind }: { kind: HoldKind }) {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  if (kind === 'stretch-left' || kind === 'stretch-right') {
    return <path d="M-8 0 H8 M-8 0 l4 -4 M-8 0 l4 4 M8 0 l-4 -4 M8 0 l-4 4" {...common} />;
  }
  if (kind === 'stretch-top') {
    return <path d="M0 -8 V8 M0 -8 l-4 4 M0 -8 l4 4 M0 8 l-4 -4 M0 8 l4 -4" {...common} />;
  }
  if (kind === 'add-divider') {
    return <path d="M-3 -8 V8 M3.5 -2 h6 M6.5 -5 v6" {...common} />;
  }
  return <path d="M-3 -8 V8 M3 -3 l6 6 M9 -3 l-6 6" {...common} />;
}

export function HoldRing({ ring }: { ring: RingState | null }) {
  if (!ring) return null;
  return (
    <div
      key={ring.key}
      className={`closet3d-hold closet3d-hold--${ring.phase}`}
      style={
        {
          left: ring.x,
          top: ring.y,
          '--hold-delay': `${HOLD_DELAY_MS}ms`,
          '--hold-fill': `${HOLD_FILL_MS}ms`,
          '--hold-c': C.toFixed(2),
        } as React.CSSProperties
      }
      aria-hidden="true"
    >
      <svg width="52" height="52" viewBox="-26 -26 52 52">
        <circle className="closet3d-hold-track" r={R} />
        <circle className="closet3d-hold-fill" r={R} strokeDasharray={C.toFixed(2)} transform="rotate(-90)" />
        <g className="closet3d-hold-glyph">
          <Glyph kind={ring.kind} />
        </g>
      </svg>
      {ring.phase === 'fail' && ring.message && <div className="closet3d-hold-msg">{ring.message}</div>}
    </div>
  );
}

export function HoverHint({ hint }: { hint: HintState | null }) {
  if (!hint) return null;
  return (
    <div className="closet3d-hint" style={{ left: hint.x, top: hint.y }} role="tooltip">
      {hint.text}
    </div>
  );
}
