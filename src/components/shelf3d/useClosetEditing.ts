// Зміни форми шафи затисненням: розтягування за стінки й кришку, перегородки на полицях.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import {
  applyStretch,
  capUnderY,
  closetsEqual,
  planAddDivider,
  planRemoveDivider,
  rowsForTopY,
  type BookMove,
  type ClosetLayout,
  type ClosetState,
  type StretchEdge,
} from './closet';
import { CASE_FRONT_Z, type HoldPayload } from './Closet3D';
import { HOLD_CLICK_GUARD_MS, HOLD_TOTAL_MS, holdMovedTooFar, isStretchKind, type HoldKind } from './holdGesture';
import type { HintState, RingState } from './HoldRing';

export interface ClosetEditingMessages {
  noRoom: string;
  edge: string;
  onDivider: string;
  hintStretchSide: string;
  hintStretchTop: string;
  hintRemoveDivider: string;
  hintEmptyShelf: string;
}

interface Active {
  pointerId: number;
  startX: number;
  startY: number;
  pointerType: string;
  kind: HoldKind;
  payload: HoldPayload;
  timer: number;
  fired: boolean;
  /** Шафа на момент натискання: від неї рахуємо межі розтягування й перегородки. */
  base: ClosetLayout;
  grabOffset: number;
}

interface Options {
  layout: ClosetLayout;
  enabled: boolean;
  onClosetChange?: (closet: ClosetState, moves: BookMove[]) => void;
  threeRef: React.MutableRefObject<{ camera: THREE.Camera; dom: HTMLElement } | null>;
  messages: ClosetEditingMessages;
}

const HINT_DELAY_MS = 750;

export function useClosetEditing({ layout, enabled, onClosetChange, threeRef, messages }: Options) {
  const [ring, setRing] = useState<RingState | null>(null);
  const [hint, setHint] = useState<HintState | null>(null);
  const [draft, setDraft] = useState<ClosetState | null>(null);
  const [stretchEdge, setStretchEdge] = useState<StretchEdge | null>(null);
  const active = useRef<Active | null>(null);
  const firedAt = useRef(-Infinity);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const changeRef = useRef(onClosetChange);
  changeRef.current = onClosetChange;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const draftRef = useRef<ClosetState | null>(null);
  const ringTimer = useRef(0);
  const hintTimer = useRef(0);
  const hover = useRef<{ kind: HoldKind; x: number; y: number } | null>(null);

  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const plane = useMemo(() => new THREE.Plane(new THREE.Vector3(0, 0, 1), -(CASE_FRONT_Z + 0.03)), []);
  const ndc = useMemo(() => new THREE.Vector2(), []);
  const hit = useMemo(() => new THREE.Vector3(), []);

  const worldAt = useCallback(
    (clientX: number, clientY: number): THREE.Vector3 | null => {
      const three = threeRef.current;
      if (!three) return null;
      const rect = three.dom.getBoundingClientRect();
      ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, three.camera);
      return raycaster.ray.intersectPlane(plane, hit) ? hit : null;
    },
    [threeRef, raycaster, plane, ndc, hit]
  );

  const hideRingSoon = useCallback((ms: number) => {
    window.clearTimeout(ringTimer.current);
    ringTimer.current = window.setTimeout(() => setRing(null), ms);
  }, []);

  const complete = useCallback(
    (a: Active) => {
      if (active.current !== a) return;
      a.fired = true;
      firedAt.current = performance.now();
      if (isStretchKind(a.kind)) {
        const edge: StretchEdge = a.kind === 'stretch-left' ? 'left' : a.kind === 'stretch-right' ? 'right' : 'top';
        const grab = a.payload.grab ?? { x: 0, y: 0 };
        a.grabOffset = edge === 'left' ? grab.x - a.base.left : edge === 'right' ? grab.x - a.base.right : grab.y - capUnderY(a.base.rows);
        setStretchEdge(edge);
        setRing((r) => (r ? { ...r, phase: 'done' } : r));
        hideRingSoon(300);
        return;
      }
      const res =
        a.kind === 'add-divider'
          ? planAddDivider(a.base, a.payload.row ?? 0, a.payload.x ?? 0)
          : planRemoveDivider(a.base, a.payload.dividerId ?? -1);
      if (res.ok) {
        changeRef.current?.(res.closet, res.moves);
        setRing((r) => (r ? { ...r, phase: 'done' } : r));
        hideRingSoon(300);
      } else {
        const m = messagesRef.current;
        const message = res.reason === 'edge' ? m.edge : res.reason === 'on-divider' ? m.onDivider : m.noRoom;
        setRing((r) => (r ? { ...r, phase: 'fail', message } : r));
        hideRingSoon(1600);
      }
    },
    [hideRingSoon]
  );

  const cancel = useCallback(() => {
    const a = active.current;
    if (!a) return;
    window.clearTimeout(a.timer);
    active.current = null;
    if (!a.fired) {
      window.clearTimeout(ringTimer.current);
      setRing(null);
    }
  }, []);

  const startHold = useCallback(
    (e: ThreeEvent<PointerEvent>, kind: HoldKind, payload: HoldPayload) => {
      if (!enabled || active.current) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const ne = e.nativeEvent;
      const a: Active = {
        pointerId: e.pointerId,
        startX: ne.clientX,
        startY: ne.clientY,
        pointerType: e.pointerType,
        kind,
        payload,
        timer: 0,
        fired: false,
        base: layoutRef.current,
        grabOffset: 0,
      };
      a.timer = window.setTimeout(() => complete(a), HOLD_TOTAL_MS);
      active.current = a;
      window.clearTimeout(ringTimer.current);
      window.clearTimeout(hintTimer.current);
      setHint(null);
      setRing({ key: performance.now(), x: ne.clientX, y: ne.clientY, kind, phase: 'run' });
    },
    [enabled, complete]
  );

  useEffect(() => {
    const onMove = (ev: PointerEvent) => {
      const a = active.current;
      if (!a || ev.pointerId !== a.pointerId) return;
      if (!a.fired) {
        if (holdMovedTooFar({ x: a.startX, y: a.startY }, { x: ev.clientX, y: ev.clientY }, a.pointerType)) cancel();
        return;
      }
      if (!isStretchKind(a.kind)) return;
      const p = worldAt(ev.clientX, ev.clientY);
      if (!p) return;
      let next: ClosetState;
      if (a.kind === 'stretch-top') next = applyStretch(a.base, 'top', rowsForTopY(p.y - a.grabOffset));
      else next = applyStretch(a.base, a.kind === 'stretch-left' ? 'left' : 'right', p.x - a.grabOffset);
      const prev = draftRef.current ?? a.base.effective;
      if (!closetsEqual(prev, next)) {
        draftRef.current = next;
        setDraft(next);
      }
    };
    const onUp = (ev: PointerEvent) => {
      const a = active.current;
      if (!a || ev.pointerId !== a.pointerId) return;
      window.clearTimeout(a.timer);
      active.current = null;
      if (!a.fired) {
        window.clearTimeout(ringTimer.current);
        setRing(null);
        return;
      }
      firedAt.current = performance.now();
      if (isStretchKind(a.kind)) {
        const result = draftRef.current;
        if (result && !closetsEqual(result, a.base.effective)) changeRef.current?.(result, []);
        draftRef.current = null;
        setDraft(null);
        setStretchEdge(null);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [cancel, worldAt]);

  // Режим змінився (відкрили книжку, модалку): усе незавершене скасовуємо
  useEffect(() => {
    if (enabled) return;
    cancel();
    draftRef.current = null;
    setDraft(null);
    setStretchEdge(null);
    setHint(null);
    hover.current = null;
  }, [enabled, cancel]);

  useEffect(
    () => () => {
      window.clearTimeout(ringTimer.current);
      window.clearTimeout(hintTimer.current);
      if (active.current) window.clearTimeout(active.current.timer);
    },
    []
  );

  const hintText = useCallback((kind: HoldKind) => {
    const m = messagesRef.current;
    if (kind === 'stretch-left' || kind === 'stretch-right') return m.hintStretchSide;
    if (kind === 'stretch-top') return m.hintStretchTop;
    if (kind === 'remove-divider') return m.hintRemoveDivider;
    return m.hintEmptyShelf;
  }, []);

  /** Миша над зоною шафи: підказка з'являється, якщо постояти, і зникає, щойно миша відійде. */
  const onHoverKind = useCallback(
    (kind: HoldKind | null, e?: ThreeEvent<PointerEvent>) => {
      if (!kind || !e) {
        hover.current = null;
        window.clearTimeout(hintTimer.current);
        setHint(null);
        return;
      }
      const x = e.nativeEvent.clientX;
      const y = e.nativeEvent.clientY;
      const prev = hover.current;
      if (prev && prev.kind === kind && Math.hypot(prev.x - x, prev.y - y) < 24) return;
      hover.current = { kind, x, y };
      window.clearTimeout(hintTimer.current);
      setHint(null);
      hintTimer.current = window.setTimeout(() => {
        if (!active.current && hover.current?.kind === kind) setHint({ x, y, text: hintText(kind) });
      }, HINT_DELAY_MS);
    },
    [hintText]
  );

  const isClickBlocked = useCallback(() => {
    const a = active.current;
    return (a !== null && a.fired) || performance.now() - firedAt.current < HOLD_CLICK_GUARD_MS;
  }, []);

  return { ring, hint, draft, stretchEdge, startHold, onHoverKind, isClickBlocked };
}
