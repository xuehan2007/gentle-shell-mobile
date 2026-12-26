import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { type PanGesture, usePanGesture } from 'react-native-gesture-handler';

export const GRID = 20;
export const LONG_PRESS_MS = 300;
export const TOUCH_SLOP = 10;

export interface Point {
  x: number;
  y: number;
}

export interface Delta {
  dx: number;
  dy: number;
}

export function snap(v: number, grid: number = GRID): number {
  return grid > 0 ? Math.round(v / grid) * grid : v;
}

export function canvasDelta(dx: number, dy: number, scale: number): Delta {
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return { dx: dx / s, dy: dy / s };
}

export function dragTo(start: Point, delta: Delta, grid: number = GRID): Point {
  return { x: snap(start.x + delta.dx, grid), y: snap(start.y + delta.dy, grid) };
}

export const DragScaleContext = createContext<() => number>(() => 1);

// The drags in progress, app-wide: the transcript and the boards hold their scroll while one is
// (`useDragging`).
let holds = 0;
const watchers = new Set<() => void>();
const tell = () => watchers.forEach((watcher) => watcher());

export function holdDrag(): () => void {
  holds += 1;
  tell();
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    holds -= 1;
    tell();
  };
}

const watch = (watcher: () => void) => {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
};
const anyHeld = () => holds > 0;

export function useDragging(): boolean {
  return useSyncExternalStore(watch, anyHeld, anyHeld);
}

export interface DragInfo extends Delta {
  pageX: number;
  pageY: number;
}

export interface DragOptions {
  enabled?: boolean;
  longPressMs?: number;
  scale?: () => number;
  testID?: string;
  onGrant?(at: Point): void;
  onStart?(info: DragInfo): void;
  onMove?(info: DragInfo): void;
  onEnd?(info: DragInfo): void;
  onCancel?(): void;
}

type PanEvent = { x?: number; y?: number; absoluteX?: number; absoluteY?: number; translationX?: number; translationY?: number };
type EndEvent = PanEvent & { canceled: boolean };

function dragger(first: DragOptions, firstScale: () => number, setDragging: (on: boolean) => void) {
  let options = first;
  let contextScale = firstScale;
  let release: (() => void) | null = null;
  let last: DragInfo = { dx: 0, dy: 0, pageX: 0, pageY: 0 };
  const place = (e: PanEvent): DragInfo => ({
    ...canvasDelta(e.translationX ?? 0, e.translationY ?? 0, (options.scale ?? contextScale)()),
    pageX: e.absoluteX ?? 0,
    pageY: e.absoluteY ?? 0,
  });
  const finish = (dropped: boolean, tell = true) => {
    if (!release) return;
    release();
    release = null;
    setDragging(false);
    if (!tell) return;
    if (dropped) options.onEnd?.(last);
    else options.onCancel?.();
  };
  return {
    callbacks: {
      onBegin: (e: PanEvent) => options.onGrant?.({ x: e.x ?? 0, y: e.y ?? 0 }),
      onActivate: (e: PanEvent) => {
        finish(false);
        last = { ...place(e), dx: 0, dy: 0 };
        release = holdDrag();
        setDragging(true);
        options.onStart?.(last);
      },
      onUpdate: (e: PanEvent) => {
        if (!release) return;
        last = place(e);
        options.onMove?.(last);
      },
      onDeactivate: (e: EndEvent) => {
        if (!e.canceled && release) last = place(e);
        finish(!e.canceled);
      },
      // Every touch ends here (lifted, failed or cancelled): nothing stays held.
      onFinalize: () => finish(false),
    },
    update(next: DragOptions, scale: () => number) {
      options = next;
      contextScale = scale;
    },
    dispose() {
      finish(false);
    },
  };
}

export function useDrag(options: DragOptions): { gesture: PanGesture; dragging: boolean } {
  const contextScale = useContext(DragScaleContext);
  const [dragging, setDragging] = useState(false);
  const [drag] = useState(() => dragger(options, contextScale, setDragging));
  useEffect(() => drag.update(options, contextScale));
  useEffect(() => drag.dispose, [drag]);
  const enabled = options.enabled !== false;
  const ms = options.longPressMs ?? LONG_PRESS_MS;
  const config = useMemo(
    () => ({
      enabled,
      testID: options.testID,
      ...(ms > 0 ? { activateAfterLongPress: ms } : { minDistance: 0 }),
      // The callbacks set React state and call the kinds: on the JS thread.
      runOnJS: true,
      disableReanimated: true,
      ...drag.callbacks,
    }),
    [drag, enabled, ms, options.testID],
  );
  const gesture = usePanGesture(config);
  return { gesture, dragging };
}
