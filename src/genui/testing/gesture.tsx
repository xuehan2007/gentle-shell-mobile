import { act } from '@testing-library/react-native';
import { createGestureController, type GestureController } from 'react-native-gesture-handler/jest-utils';

import { LONG_PRESS_MS, TOUCH_SLOP } from '../ui/drag';

type Element = { props: Record<string, unknown>; parent?: Element | null };
type Point = { x: number; y: number };

const ORIGIN = 100;

type Resolved = { handlerType: string; enabled: boolean | undefined };
type Recognizer = GestureController & { config: { activateAfterLongPress?: number; minDist?: number; maxDist?: number } };

const { findGesture } = jest.requireActual<{ findGesture(tag: number): Pick<Recognizer, 'config'> | undefined }>(
  'react-native-gesture-handler/lib/module/handlers/handlersRegistry',
);

function gesturesOf(target: Element): { pan?: Recognizer; tap?: Recognizer } {
  let node: Element | null | undefined = target;
  while (node && !Array.isArray(node.props?.handlerTags)) node = node.parent;
  if (!node) throw new Error(`no gesture detector holds ${String(target.props?.testID)}`);
  const found: { pan?: Recognizer; tap?: Recognizer } = {};
  for (const tag of node.props.handlerTags as number[]) {
    const controller: GestureController = createGestureController({ handlerTag: tag, detectorCallbacks: {} } as never) as unknown as GestureController;
    const data = (controller as unknown as { resolveHandlerData(): Resolved }).resolveHandlerData();
    if (data.enabled === false) continue;
    const shipped = findGesture(tag);
    if (!shipped) throw new Error(`gesture ${tag} is not registered`);
    const recognizer = Object.assign(controller, { config: shipped.config });
    if (data.handlerType === 'PanGestureHandler') found.pan = recognizer;
    else if (data.handlerType === 'TapGestureHandler') found.tap = recognizer;
  }
  return found;
}

/** A finger on the native side: when a gesture begins, activates or fails comes from the shipped gesture's own config. */
export function finger(target: Element, local: Point = { x: 4, y: 4 }) {
  const { pan, tap } = gesturesOf(target);
  let panning: 'idle' | 'pressing' | 'dragging' = 'idle';
  let tapping = false;
  let held = 0;
  let at = { dx: 0, dy: 0 };
  const event = () => ({
    x: local.x + at.dx,
    y: local.y + at.dy,
    absoluteX: ORIGIN + local.x + at.dx,
    absoluteY: ORIGIN + local.y + at.dy,
    translationX: at.dx,
    translationY: at.dy,
    numberOfPointers: 1,
  });
  const run = async (step: () => void) => {
    await act(async () => {
      step();
    });
  };
  const activate = () =>
    run(() => {
      panning = 'dragging';
      pan?.activate(event());
      if (tapping) tap?.cancel(event());
      tapping = false;
    });
  return {
    async down() {
      at = { dx: 0, dy: 0 };
      held = 0;
      panning = pan ? 'pressing' : 'idle';
      tapping = !!tap;
      await run(() => {
        pan?.begin(event());
        tap?.begin(event());
      });
    },
    async rest(ms = LONG_PRESS_MS + 20) {
      await act(async () => {
        jest.advanceTimersByTime(ms);
      });
      held += ms;
      const longPress = pan?.config.activateAfterLongPress;
      if (panning === 'pressing' && longPress !== undefined && held >= longPress) await activate();
    },
    async moveTo(dx: number, dy: number) {
      at = { dx, dy };
      const moved = Math.hypot(dx, dy);
      if (panning === 'pressing' && pan?.config.activateAfterLongPress === undefined && moved >= (pan?.config.minDist ?? TOUCH_SLOP)) await activate();
      await run(() => {
        if (panning === 'dragging') pan?.update(event());
        // Moved before the long press: the native pan fails and the scroll takes the touch.
        if (panning === 'pressing' && pan?.config.activateAfterLongPress !== undefined && moved > TOUCH_SLOP) {
          pan.fail(event());
          panning = 'idle';
        }
        if (tapping && moved > (tap?.config.maxDist ?? Infinity)) {
          tap?.fail(event());
          tapping = false;
        }
      });
    },
    async up() {
      await run(() => {
        if (panning === 'dragging') pan?.end(event());
        else if (panning === 'pressing') pan?.fail(event());
        panning = 'idle';
        if (tapping) {
          tap?.activate(event());
          tap?.end(event());
        }
        tapping = false;
      });
    },
    async cancel() {
      await run(() => {
        if (panning !== 'idle') pan?.cancel(event());
        if (tapping) tap?.cancel(event());
        panning = 'idle';
        tapping = false;
      });
    },
    async drag(dx: number, dy: number, steps = 2) {
      await this.down();
      await this.rest();
      for (let i = 1; i <= steps; i++) await this.moveTo((dx * i) / steps, (dy * i) / steps);
      await this.up();
    },
    async tap() {
      await this.down();
      await this.up();
    },
    async swipe(dx: number, dy: number) {
      await this.down();
      await this.moveTo(dx, dy);
      await this.up();
      await this.rest();
    },
  };
}

export async function tap(target: Element, local: Point = { x: 4, y: 4 }) {
  await finger(target, local).tap();
}

export async function drag(target: Element, dx: number, dy: number, local: Point = { x: 4, y: 4 }) {
  await finger(target, local).drag(dx, dy);
}

export async function touchTap(target: Element) {
  await tap(target);
}
