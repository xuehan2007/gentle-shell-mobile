import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { GestureDetector, GestureHandlerRootView, State } from 'react-native-gesture-handler';
import { createGestureController, fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';

import { ExpandedContext, Expanded, ThoughtClock, ThoughtClockContext } from '../../conversation/ui/hooks';
import { TranscriptList } from '../../conversation/ui/TranscriptList';
import type { UserItem } from '../../conversation/types';
import { Surface } from '../Surface';
import { kanbanDetails } from '../testing/fixtures';
import { drag, finger, tap } from '../testing/gesture';
import { onlyPrompt, zoomDrawing } from '../testing/surface';
import { Canvas, useTapDrag } from '../ui/Canvas';
import { LONG_PRESS_MS, useDrag, useDragging } from '../ui/drag';
import { fakeTimeHere } from '../../testing/fakeTimeHere';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));

fakeTimeHere();

const Root = ({ children }: { children: ReactNode }) => <GestureHandlerRootView>{children}</GestureHandlerRootView>;
type Hook = { config: Record<string, unknown> };
const config = (id: string) => (getByGestureTestId(id) as unknown as Hook).config;

function Probe({ longPressMs, seen }: { longPressMs?: number; seen: string[] }) {
  const { gesture } = useDrag({
    testID: 'probe-drag',
    longPressMs,
    onStart: () => seen.push('start'),
    onMove: (i) => seen.push(`move ${i.dx},${i.dy}`),
    onEnd: (i) => seen.push(`end ${i.dx},${i.dy}`),
    onCancel: () => seen.push('cancel'),
  });
  return (
    <GestureDetector gesture={gesture}>
      <View testID="probe" />
    </GestureDetector>
  );
}

describe('useDrag: a long press, then a pan', () => {
  it('the pan activates only after the 300 ms long press, so a move before it fails natively (the scroll’s)', async () => {
    await render(
      <Root>
        <Probe seen={[]} />
      </Root>,
    );
    expect(LONG_PRESS_MS).toBe(300);
    expect(config('probe-drag')).toMatchObject({ activateAfterLongPress: 300 });
  });

  it('a pen or a mouse (no long press) drags at once', async () => {
    await render(
      <Root>
        <Probe longPressMs={0} seen={[]} />
      </Root>,
    );
    const c = config('probe-drag');
    expect(c.activateAfterLongPress).toBeUndefined();
    expect(c.minDist).toBe(0);
  });

  it('arms after the long press: a tremble before it is no scroll, and it drags from then on until the lift', async () => {
    const seen: string[] = [];
    await render(
      <Root>
        <Probe seen={seen} />
      </Root>,
    );
    const f = finger(screen.getByTestId('probe'));
    await f.down();
    await f.moveTo(2, 1);
    await f.rest(LONG_PRESS_MS - 1);
    expect(seen).toEqual([]);
    await f.rest(1);
    expect(seen).toEqual(['start']);
    await f.moveTo(80, 0);
    await f.up();
    expect(seen).toEqual(['start', 'move 80,0', 'end 80,0']);
  });

  it('a move past the slop before it arms is a scroll: resting afterwards no longer arms it', async () => {
    const seen: string[] = [];
    await render(
      <Root>
        <Probe seen={seen} />
      </Root>,
    );
    const f = finger(screen.getByTestId('probe'));
    await f.down();
    await f.moveTo(0, 12);
    await f.rest();
    await f.moveTo(0, 60);
    await f.up();
    expect(seen).toEqual([]);
  });

  it('without a long press the first move drags, with no rest', async () => {
    const seen: string[] = [];
    await render(
      <Root>
        <Probe longPressMs={0} seen={seen} />
      </Root>,
    );
    const f = finger(screen.getByTestId('probe'));
    await f.down();
    await f.moveTo(1, 0);
    await f.up();
    expect(seen).toEqual(['start', 'move 1,0', 'end 1,0']);
  });

  it('the scroll keeps the touch while idle, pressing or scrolling, and loses it only while a drag is on', async () => {
    const Held = () => <Text testID="held">{String(useDragging())}</Text>;
    await render(
      <Root>
        <Probe seen={[]} />
        <Held />
      </Root>,
    );
    const held = () => screen.getByTestId('held').props.children;
    const f = finger(screen.getByTestId('probe'));
    expect(held()).toBe('false');
    await f.down();
    expect(held()).toBe('false');
    await f.moveTo(0, 12);
    expect(held()).toBe('false');
    await f.up();
    await f.down();
    await f.rest();
    expect(held()).toBe('true');
    await f.up();
    expect(held()).toBe('false');
  });

  it('activated, it moves by the translation and the lift drops there', async () => {
    const seen: string[] = [];
    await render(
      <Root>
        <Probe seen={seen} />
      </Root>,
    );
    await act(async () => {
      fireGestureHandler(getByGestureTestId('probe-drag'), [
        { state: State.BEGAN, translationX: 0, translationY: 0 },
        { state: State.ACTIVE, translationX: 0, translationY: 0 },
        { translationX: 30, translationY: -40 },
        { state: State.END, translationX: 30, translationY: -40 },
      ]);
    });
    expect(seen).toEqual(['start', 'move 30,-40', 'end 30,-40']);
  });

  it('a swipe (the pan began, then failed) never starts a drag', async () => {
    const seen: string[] = [];
    await render(
      <Root>
        <Probe seen={seen} />
      </Root>,
    );
    const pan = createGestureController('probe-drag');
    await act(async () => {
      pan.begin({ translationX: 0, translationY: 0 });
      pan.fail({ translationX: 0, translationY: 40 });
    });
    expect(seen).toEqual([]);
  });

  it('a drag the system took away puts the thing back', async () => {
    const seen: string[] = [];
    await render(
      <Root>
        <Probe seen={seen} />
      </Root>,
    );
    const pan = createGestureController('probe-drag');
    await act(async () => {
      pan.begin({ translationX: 0, translationY: 0 });
      pan.activate({ translationX: 0, translationY: 0 });
      pan.cancel({ translationX: 12, translationY: 0 });
    });
    expect(seen).toEqual(['start', 'cancel']);
  });
});

describe('useTapDrag (a canvas item) under a finger', () => {
  const Item = (props: { onTap: () => void; onEnd: (dx: number, dy: number) => void; onCancel?: () => void; draggable?: boolean }) => {
    const { gesture } = useTapDrag({ draggable: props.draggable, onTap: props.onTap, onEnd: (i) => props.onEnd(i.dx, i.dy), onCancel: props.onCancel });
    return (
      <GestureDetector gesture={gesture}>
        <View testID="item" />
      </GestureDetector>
    );
  };

  it('a tap taps; a long press and a move drags (no tap); a quick move does neither', async () => {
    const onTap = jest.fn();
    const onEnd = jest.fn();
    await render(
      <Root>
        <Item onTap={onTap} onEnd={onEnd} />
      </Root>,
    );
    await tap(screen.getByTestId('item'));
    expect(onTap).toHaveBeenCalledTimes(1);
    await drag(screen.getByTestId('item'), 30, -10);
    expect(onEnd).toHaveBeenCalledWith(30, -10);
    expect(onTap).toHaveBeenCalledTimes(1);
    await finger(screen.getByTestId('item')).swipe(0, 40);
    expect(onTap).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('a touch the system takes away ends a press and a drag alike: no tap, no drop, and the next touch works', async () => {
    const onTap = jest.fn();
    const onEnd = jest.fn();
    const onCancel = jest.fn();
    await render(
      <Root>
        <Item onTap={onTap} onEnd={onEnd} onCancel={onCancel} />
      </Root>,
    );
    const f = finger(screen.getByTestId('item'));
    await f.down();
    await f.cancel();
    expect(onCancel).not.toHaveBeenCalled();
    await f.down();
    await f.rest();
    await f.moveTo(30, 0);
    await f.cancel();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onTap).not.toHaveBeenCalled();
    expect(onEnd).not.toHaveBeenCalled();
    await f.drag(30, -10);
    expect(onEnd).toHaveBeenCalledWith(30, -10);
  });

  it('read-only items only tap', async () => {
    const onTap = jest.fn();
    const onEnd = jest.fn();
    await render(
      <Root>
        <Item onTap={onTap} onEnd={onEnd} draggable={false} />
      </Root>,
    );
    await drag(screen.getByTestId('item'), 30, 0);
    expect(onEnd).not.toHaveBeenCalled();
    await tap(screen.getByTestId('item'));
    expect(onTap).toHaveBeenCalledTimes(1);
  });
});

describe('while a card drags, the conversation and the board hold still', () => {
  const said: UserItem = { kind: 'user', key: 'u-1', text: 'hi', images: [] };
  const stores = { expanded: new Expanded(), thoughts: new ThoughtClock() };

  async function conversation(onEvent = jest.fn()) {
    await render(
      <ExpandedContext.Provider value={stores.expanded}>
        <ThoughtClockContext.Provider value={stores.thoughts}>
          <TranscriptList items={[said]} />
          <Surface surface={kanbanDetails} onEvent={onEvent} />
        </ThoughtClockContext.Provider>
      </ExpandedContext.Provider>,
    );
    return onEvent;
  }
  const scrolls = () => ({
    transcript: screen.getByTestId('transcript').props.scrollEnabled !== false,
    board: screen.getByTestId('kanban-scroll').props.scrollEnabled !== false,
  });

  it('a long-press drag turns both scrolls off until the drop, which waits as the order op', async () => {
    const onEvent = await conversation();
    expect(scrolls()).toEqual({ transcript: true, board: true });
    const card = createGestureController('kanban-card-k1-drag');
    await act(async () => {
      card.begin({ translationX: 0, translationY: 0 });
      card.activate({ translationX: 0, translationY: 0 });
    });
    expect(scrolls()).toEqual({ transcript: false, board: false });
    expect(screen.getByTestId('kanban-lifted')).toBeTruthy();
    await act(async () => {
      card.update({ translationX: 124, translationY: 10 });
      card.update({ translationX: 248, translationY: 20 });
      card.end({ translationX: 248, translationY: 20 });
    });
    expect(scrolls()).toEqual({ transcript: true, board: true });
    expect(screen.queryByTestId('kanban-lifted')).toBeNull();
    await fireEvent.press(screen.getByTestId('genui-send'));
    expect(onlyPrompt(onEvent).changes).toEqual([{ op: 'order', column: 'doing', cards: ['k2', 'k1'] }]);
  });

  it('a plain swipe on a card is the scroll’s: nothing lifts, nothing changes, both still scroll', async () => {
    const onEvent = await conversation();
    const card = createGestureController('kanban-card-k1-drag');
    await act(async () => {
      card.begin({ translationX: 0, translationY: 0 });
      card.fail({ translationX: 0, translationY: 60 });
    });
    expect(scrolls()).toEqual({ transcript: true, board: true });
    expect(screen.queryByTestId('kanban-lifted')).toBeNull();
    expect(screen.queryByTestId('genui-changes')).toBeNull();
    expect(onEvent).not.toHaveBeenCalled();
  });

  it('a drag the system cancelled leaves no lock behind', async () => {
    await conversation();
    const card = createGestureController('kanban-card-k1-drag');
    await act(async () => {
      card.begin({ translationX: 0, translationY: 0 });
      card.activate({ translationX: 0, translationY: 0 });
      card.update({ translationX: 100, translationY: 0 });
      card.cancel({ translationX: 100, translationY: 0 });
    });
    expect(scrolls()).toEqual({ transcript: true, board: true });
    expect(screen.queryByTestId('kanban-lifted')).toBeNull();
    expect(screen.queryByTestId('genui-changes')).toBeNull();
  });

  it('a card unmounted mid-drag lets the transcript scroll again', async () => {
    const view = await render(
      <ExpandedContext.Provider value={stores.expanded}>
        <ThoughtClockContext.Provider value={stores.thoughts}>
          <TranscriptList items={[said]} />
          <Surface surface={kanbanDetails} onEvent={jest.fn()} />
        </ThoughtClockContext.Provider>
      </ExpandedContext.Provider>,
    );
    const card = createGestureController('kanban-card-k1-drag');
    await act(async () => {
      card.begin({ translationX: 0, translationY: 0 });
      card.activate({ translationX: 0, translationY: 0 });
    });
    expect(screen.getByTestId('transcript').props.scrollEnabled).toBe(false);
    await view.rerender(
      <ExpandedContext.Provider value={stores.expanded}>
        <ThoughtClockContext.Provider value={stores.thoughts}>
          <TranscriptList items={[said]} />
        </ThoughtClockContext.Provider>
      </ExpandedContext.Provider>,
    );
    expect(screen.getByTestId('transcript').props.scrollEnabled).not.toBe(false);
  });
});

// Full screen: the stage's pan and pinch.
function CanvasItem({ onTap, onEnd }: { onTap: () => void; onEnd: (dx: number, dy: number) => void }) {
  const { gesture } = useTapDrag({ testID: 'item', onTap, onEnd: (i) => onEnd(i.dx, i.dy) });
  return (
    <GestureDetector gesture={gesture}>
      <View testID="item" style={{ position: 'absolute', left: 100, top: 100, width: 80, height: 40 }} />
    </GestureDetector>
  );
}

function Board({ onTap, onEnd }: { onTap: () => void; onEnd: (dx: number, dy: number) => void }) {
  return (
    <Root>
      <Canvas width={600} height={400} full label="board">
        <View style={{ width: 600, height: 400 }}>
          <CanvasItem onTap={onTap} onEnd={onEnd} />
          <Text>board</Text>
        </View>
      </Canvas>
    </Root>
  );
}

/** The drawing's pan and zoom once Animated drew its last values (a frame). */
const drawn = async () => {
  await act(async () => {
    jest.advanceTimersByTime(16);
  });
  return zoomDrawing();
};

async function fullBoard(onTap = jest.fn(), onEnd = jest.fn()) {
  await render(<Board onTap={onTap} onEnd={onEnd} />);
  await fireEvent.layout(screen.getByTestId('genui-zoom'), { width: 1000, height: 800 });
  return { onTap, onEnd };
}

/** The stage's one-finger pan, from begin to lift. */
async function stagePan(dx: number, dy: number) {
  const pan = createGestureController('genui-zoom-pan');
  await act(async () => {
    pan.begin({ translationX: 0, translationY: 0 });
    pan.activate({ translationX: 0, translationY: 0 });
    pan.update({ translationX: dx / 2, translationY: dy / 2 });
    pan.update({ translationX: dx, translationY: dy });
    pan.end({ translationX: dx, translationY: dy });
  });
}

describe('full screen: the stage pans and zooms from anywhere', () => {
  it('a pan that starts on a blank area moves the drawing', async () => {
    await fullBoard();
    const before = await drawn();
    await stagePan(40, 30);
    const after = await drawn();
    expect(after.x - before.x).toBeCloseTo(40);
    expect(after.y - before.y).toBeCloseTo(30);
    expect(after.s).toBe(before.s);
  });

  it('a pan that starts over an item moves the drawing; the item’s gestures were cancelled: no tap, no drag', async () => {
    const { onTap, onEnd } = await fullBoard();
    const itemPan = createGestureController('item-drag');
    const itemTap = createGestureController('item-tap');
    const before = await drawn();
    await act(async () => {
      itemPan.begin({ translationX: 0, translationY: 0 });
      itemTap.begin({});
    });
    const pan = createGestureController('genui-zoom-pan');
    await act(async () => {
      pan.begin({ translationX: 0, translationY: 0 });
      pan.activate({ translationX: 8, translationY: 0 });
      // The orchestrator: the stage's pan is active, the item's own gestures end.
      itemPan.cancel({ translationX: 8, translationY: 0 });
      itemTap.cancel({});
      pan.update({ translationX: 50, translationY: 0 });
      pan.end({ translationX: 50, translationY: 0 });
    });
    expect((await drawn()).x - before.x).toBeCloseTo(50);
    expect(onTap).not.toHaveBeenCalled();
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('after an item’s drag was cancelled, the next pan is still the stage’s', async () => {
    const { onEnd } = await fullBoard();
    const itemPan = createGestureController('item-drag');
    await act(async () => {
      itemPan.begin({ translationX: 0, translationY: 0 });
      itemPan.activate({ translationX: 0, translationY: 0 });
      itemPan.cancel({ translationX: 30, translationY: 0 });
    });
    expect(onEnd).not.toHaveBeenCalled();
    expect(config('genui-zoom-pan').enabled).not.toBe(false);
    const before = await drawn();
    await stagePan(-60, 20);
    const after = await drawn();
    expect(after.x - before.x).toBeCloseTo(-60);
    expect(after.y - before.y).toBeCloseTo(20);
  });

  it('a long-press drag on an item moves the item, not the drawing', async () => {
    const { onEnd, onTap } = await fullBoard();
    const before = await drawn();
    await drag(screen.getByTestId('item'), 40, 20);
    expect(onEnd).toHaveBeenCalledWith(40 / before.s, 20 / before.s);
    expect(onTap).not.toHaveBeenCalled();
    expect(await drawn()).toEqual(before);
  });

  it('a tap on an item selects it', async () => {
    const { onTap } = await fullBoard();
    await tap(screen.getByTestId('item'));
    expect(onTap).toHaveBeenCalledTimes(1);
  });

  it('two fingers zoom about their middle', async () => {
    await fullBoard();
    const before = await drawn();
    const pinch = createGestureController('genui-zoom-pinch');
    await act(async () => {
      pinch.begin({ scale: 1, focalX: 500, focalY: 400 });
      pinch.activate({ scale: 1, focalX: 500, focalY: 400 });
      pinch.update({ scale: 2, focalX: 500, focalY: 400 });
      pinch.end({ scale: 2, focalX: 500, focalY: 400 });
    });
    const after = await drawn();
    expect(after.s).toBeCloseTo(before.s * 2);
    // The point under the fingers stays there.
    expect((500 - after.x) / after.s).toBeCloseTo((500 - before.x) / before.s);
    expect((400 - after.y) / after.s).toBeCloseTo((400 - before.y) / before.s);
  });

  it('the stage’s pan waits for the slop; the pinch runs with it', async () => {
    await fullBoard();
    // The native side's names: `minDistance` is `minDist` there.
    expect(config('genui-zoom-pan')).toMatchObject({ minDist: 6 });
    expect(config('genui-zoom-pinch').enabled).not.toBe(false);
  });
});
