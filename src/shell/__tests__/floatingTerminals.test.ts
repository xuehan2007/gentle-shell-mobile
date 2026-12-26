import { act, renderHook } from '@testing-library/react-native';

import type { RelayMessage } from '../../relay/protocol';
import { floatingTerminals, NO_FLOATING, useFloatingTerminals, type FloatingAction, type FloatingState, type ShellPlace } from '../floatingTerminals';
import type { MessageSource } from '../hosts';

const shop: ShellPlace = { machineId: 'box', cwd: '/home/me/shop', title: 'Terminal in shop' };
const api: ShellPlace = { machineId: 'other', cwd: '/home/me/api', title: 'Terminal in api' };

const run = (...actions: FloatingAction[]): FloatingState => actions.reduce(floatingTerminals, NO_FLOATING);

describe('floatingTerminals (the rules)', () => {
  it('opens a shell where asked, shown, with no id yet', () => {
    const s = run({ type: 'open', at: shop });
    expect(s.shells).toEqual([{ id: 1, machineId: 'box', cwd: '/home/me/shop', terminal: null, title: 'Terminal in shop' }]);
    expect(s.shown).toBe(1);
  });

  it('never gives a gone card’s id again', () => {
    const s = run({ type: 'open', at: shop }, { type: 'end', id: 1 }, { type: 'open', at: shop });
    expect(s.shells.map((x) => x.id)).toEqual([2]);
    expect(s.shown).toBe(2);
  });

  it('hides the shown card (its shell kept) and shows a minimised one again', () => {
    const hidden = run({ type: 'open', at: shop }, { type: 'hide' });
    expect(hidden.shown).toBeNull();
    expect(hidden.shells).toHaveLength(1);
    expect(floatingTerminals(hidden, { type: 'show', id: 1 }).shown).toBe(1);
  });

  it('toggles: hides the shown card, else shows the latest one of the shown machine and folder, else opens one there; with no place, the last one', () => {
    const two = run({ type: 'open', at: shop }, { type: 'open', at: api }, { type: 'hide' });
    // Shown → hidden.
    expect(floatingTerminals({ ...two, shown: 2 }, { type: 'toggle', at: shop }).shown).toBeNull();
    // The shown place's own, not the newest.
    expect(floatingTerminals(two, { type: 'toggle', at: shop }).shown).toBe(1);
    expect(floatingTerminals(two, { type: 'toggle', at: { ...shop, cwd: '/home/me/shop/' } }).shown).toBe(1);
    const three = run({ type: 'open', at: shop }, { type: 'open', at: api }, { type: 'open', at: shop }, { type: 'open', at: api }, { type: 'hide' });
    expect(floatingTerminals(three, { type: 'toggle', at: shop }).shown).toBe(3);
    // Another folder of the same machine, or the same folder on another machine: a new one there.
    for (const at of [{ ...shop, cwd: '/home/me/blog', title: 'Terminal in blog' }, { ...shop, machineId: 'third' }]) {
      const there = floatingTerminals(two, { type: 'toggle', at });
      expect(there.shells).toHaveLength(3);
      expect(there.shells[2]).toEqual({ id: 3, terminal: null, ...at });
      expect(there.shown).toBe(3);
    }
    // No live machine: the last one.
    expect(floatingTerminals(two, { type: 'toggle', at: null }).shown).toBe(2);
    // None kept: a new one where asked.
    const opened = floatingTerminals(NO_FLOATING, { type: 'toggle', at: shop });
    expect(opened.shells).toHaveLength(1);
    expect(opened.shown).toBe(1);
    // None kept and nowhere to open one: nothing.
    expect(floatingTerminals(NO_FLOATING, { type: 'toggle', at: null })).toBe(NO_FLOATING);
  });

  it('learns a shell’s id', () => {
    const s = run({ type: 'open', at: shop }, { type: 'open', at: api }, { type: 'attach', id: 1, terminal: 't-1' });
    expect(s.shells.map((x) => x.terminal)).toEqual(['t-1', null]);
  });

  it('ends a shell: its card goes if shown, another shown card stays', () => {
    const two = run({ type: 'open', at: shop }, { type: 'open', at: api });
    expect(floatingTerminals(two, { type: 'end', id: 2 })).toMatchObject({ shown: null, shells: [{ id: 1 }] });
    expect(floatingTerminals(two, { type: 'end', id: 1 })).toMatchObject({ shown: 2, shells: [{ id: 2 }] });
  });

  it('drops the shells the host says ended, only on that machine', () => {
    const s = run({ type: 'open', at: shop }, { type: 'attach', id: 1, terminal: 't-1' }, { type: 'open', at: api }, { type: 'attach', id: 2, terminal: 't-1' }, { type: 'hide' });
    const after = floatingTerminals(s, { type: 'exited', machineId: 'box', terminal: 't-1' });
    expect(after.shells.map((x) => x.id)).toEqual([2]);
    // Nothing of its own: the same state.
    expect(floatingTerminals(after, { type: 'exited', machineId: 'box', terminal: 't-9' })).toBe(after);
  });
});

/** Hosts whose messages a test delivers. */
function fakeSource() {
  const listeners = new Map<string, Set<(m: RelayMessage) => void>>();
  const source: MessageSource = {
    client: (machineId) => ({
      subscribe(listener) {
        const set = listeners.get(machineId) ?? new Set();
        listeners.set(machineId, set);
        set.add(listener);
        return () => void set.delete(listener);
      },
    }),
  };
  return {
    source,
    listening: (machineId: string) => listeners.get(machineId)?.size ?? 0,
    deliver: (machineId: string, message: RelayMessage) => listeners.get(machineId)?.forEach((l) => l(message)),
  };
}

describe('useFloatingTerminals (the hook)', () => {
  const mount = (source: MessageSource, docked = true, at: ShellPlace | null = shop) =>
    renderHook((props: { docked: boolean; at: ShellPlace | null }) => useFloatingTerminals({ ...props, source, connected: 'box' }), { initialProps: { docked, at } });

  it('shows the card and the thumbnails only on a wide window; opening needs a place', async () => {
    const { source } = fakeSource();
    const { result, rerender } = await mount(source);
    await act(async () => result.current.open!());
    await act(async () => result.current.open!());
    expect(result.current.card?.id).toBe(2);
    expect(result.current.minimised.map((s) => s.id)).toEqual([1]);
    await rerender({ docked: true, at: null });
    expect(result.current.open).toBeNull();
  });

  it('a window narrowing to a phone’s hides the shown card, its shell kept; widened again it waits minimised', async () => {
    const { source } = fakeSource();
    const { result, rerender } = await mount(source);
    await act(async () => result.current.open!());
    await rerender({ docked: false, at: shop });
    expect(result.current.showing).toBe(false);
    expect(result.current.card).toBeNull();
    expect(result.current.minimised).toEqual([]);
    await rerender({ docked: true, at: shop });
    expect(result.current.card).toBeNull();
    expect(result.current.minimised.map((s) => s.id)).toEqual([1]);
  });

  it('listens to a machine only while it has a shell with an id, and drops a shell its host says ended', async () => {
    const hosts = fakeSource();
    const { result, unmount } = await mount(hosts.source);
    await act(async () => result.current.open!());
    expect(hosts.listening('box')).toBe(0);
    await act(async () => result.current.attach(1, 't-1'));
    await act(async () => result.current.hide());
    expect(hosts.listening('box')).toBe(1);
    await act(async () => hosts.deliver('box', { type: 'terminal_output', terminal: 't-1' }));
    expect(result.current.shells).toHaveLength(1);
    await act(async () => hosts.deliver('box', { type: 'terminal_closed', terminal: 't-1' }));
    expect(result.current.shells).toEqual([]);
    expect(hosts.listening('box')).toBe(0);
    await unmount();
  });

  it('an exit drops the shell too, and stops listening when unmounted', async () => {
    const hosts = fakeSource();
    const { result, unmount } = await mount(hosts.source);
    await act(async () => result.current.open!());
    await act(async () => result.current.attach(1, 't-1'));
    await act(async () => hosts.deliver('box', { type: 'terminal_exit', terminal: 't-1' }));
    expect(result.current.shells).toEqual([]);
    await act(async () => result.current.open!());
    await act(async () => result.current.attach(2, 't-2'));
    expect(hosts.listening('box')).toBe(1);
    await unmount();
    expect(hosts.listening('box')).toBe(0);
  });
});
