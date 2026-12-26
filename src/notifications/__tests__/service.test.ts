import type { FleetSnapshot, MachineView } from '../../machines/fleet';
import { MemoryStorage } from '../../machines/store';
import { NO_CAPABILITIES } from '../../relay/capabilities';
import type { SessionEntry } from '../../relay/protocol';
import { EMPTY_TABS, type TabsState } from '../../state/tabs';
import type { LocalNotification, Notifier, Permission, TapTarget } from '../notifier';
import { NOTIFICATIONS_KEY, PhoneNotifications } from '../service';
import { flush } from '../../testing/relayHarness';

function view(id: string, name: string, sessions: SessionEntry[]): MachineView {
  return { machine: { id, name, host: `${id}.ts.net`, port: 47471 }, state: 'connected', sessions, listed: true, reason: null, capabilities: NO_CAPABILITIES, via: null, unreachable: [] };
}

class FakeNotifier implements Notifier {
  granted: Permission = 'undetermined';
  answer: Permission = 'granted';
  readonly presented: LocalNotification[] = [];
  readonly calls: string[] = [];
  private tap: ((target: TapTarget) => void) | null = null;
  async permission() {
    this.calls.push('permission');
    return this.granted;
  }
  async request() {
    this.calls.push('request');
    this.granted = this.answer;
    return this.answer;
  }
  async prepare() {
    this.calls.push('prepare');
  }
  async present(n: LocalNotification) {
    this.presented.push(n);
  }
  onTap(listener: (target: TapTarget) => void) {
    this.tap = listener;
    return () => {
      this.tap = null;
    };
  }
  tapped(target: TapTarget) {
    this.tap?.(target);
  }
}

function setup(options: { stored?: string; foreground?: boolean; tabs?: TabsState } = {}) {
  let snapshot: FleetSnapshot = { machines: [view('m1', 'mac', [{ id: 'a', title: 'Fix', state: 'working' }, { id: 'b', title: 'Docs', state: 'working' }])] };
  const listeners = new Set<() => void>();
  const fleet = {
    snapshot: () => snapshot,
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  let tabs = options.tabs ?? EMPTY_TABS;
  let foreground = options.foreground ?? true;
  const storage = new MemoryStorage();
  if (options.stored) void storage.setItem(NOTIFICATIONS_KEY, options.stored);
  const notifier = new FakeNotifier();
  const service = new PhoneNotifications({ fleet, tabs: { snapshot: () => tabs }, storage, notifier, foreground: () => foreground });
  const emit = () => {
    for (const l of [...listeners]) l();
  };
  const set = (a: string, b = 'working') => {
    snapshot = { machines: [{ ...snapshot.machines[0], sessions: [{ id: 'a', title: 'Fix', state: a }, { id: 'b', title: 'Docs', state: b }] }] };
    emit();
  };
  const reach = (state: string) => {
    snapshot = { machines: snapshot.machines.map((m) => ({ ...m, state })) };
    emit();
  };
  return {
    service,
    notifier,
    storage,
    set,
    offline: () => reach('connecting'),
    online: () => reach('connected'),
    showTab: (next: TabsState) => (tabs = next),
    background: () => (foreground = false),
    emitSame: () => {
      snapshot = { machines: snapshot.machines.map((m) => ({ ...m })) };
      for (const l of [...listeners]) l();
    },
  };
}

describe('turning notifications on and off', () => {
  it('is off by default: no permission asked, nothing shown', async () => {
    const t = setup();
    await t.service.start();
    t.set('waiting');
    await flush();
    expect(t.service.state()).toMatchObject({ enabled: false, denied: false });
    expect(t.notifier.calls).toEqual([]);
    expect(t.notifier.presented).toEqual([]);
    t.service.stop();
  });

  it('asks for the permission when turned on; granted, it is on, kept, and notifies', async () => {
    const t = setup();
    await t.service.start();
    await t.service.setEnabled(true);
    expect(t.notifier.calls).toEqual(['prepare', 'request']);
    expect(t.service.state()).toMatchObject({ enabled: true, denied: false });
    expect(JSON.parse((await t.storage.getItem(NOTIFICATIONS_KEY))!)).toEqual({ enabled: true });
    t.set('waiting');
    await flush();
    expect(t.notifier.presented).toEqual([{ id: 'm1/a', title: 'Fix', body: 'Needs you · mac', machineId: 'm1', sessionId: 'a' }]);
    t.service.stop();
  });

  it('denied, it stays off with the note, and shows nothing', async () => {
    const t = setup();
    t.notifier.answer = 'denied';
    await t.service.start();
    await t.service.setEnabled(true);
    expect(t.service.state()).toMatchObject({ enabled: false, denied: true });
    expect(JSON.parse((await t.storage.getItem(NOTIFICATIONS_KEY))!)).toEqual({ enabled: false });
    t.set('error');
    await flush();
    expect(t.notifier.presented).toEqual([]);
    t.service.stop();
  });

  it('kept on from before: on again at start when still allowed, without asking', async () => {
    const t = setup({ stored: JSON.stringify({ enabled: true }) });
    t.notifier.granted = 'granted';
    await t.service.start();
    expect(t.notifier.calls).toEqual(['permission', 'prepare']);
    expect(t.service.state()).toMatchObject({ enabled: true });
    t.service.stop();
  });

  it('kept on, but the permission was taken away since: off, with the note, never asked again on its own', async () => {
    const t = setup({ stored: JSON.stringify({ enabled: true }) });
    t.notifier.granted = 'denied';
    await t.service.start();
    expect(t.notifier.calls).toEqual(['permission']);
    expect(t.service.state()).toMatchObject({ enabled: false, denied: true });
    t.service.stop();
  });

  it('turned off: nothing more is shown, and no permission is touched', async () => {
    const t = setup();
    await t.service.start();
    await t.service.setEnabled(true);
    await t.service.setEnabled(false);
    expect(t.notifier.calls).toEqual(['prepare', 'request']);
    t.set('waiting');
    await flush();
    expect(t.notifier.presented).toEqual([]);
    expect(JSON.parse((await t.storage.getItem(NOTIFICATIONS_KEY))!)).toEqual({ enabled: false });
    t.service.stop();
  });
});

describe('what is shown', () => {
  async function on(options: Parameters<typeof setup>[0] = {}) {
    const t = setup(options);
    await t.service.start();
    await t.service.setEnabled(true);
    return t;
  }

  it('persists each local event switch across restarts without muting other events', async () => {
    const t = await on();
    await t.service.setEvent('finished', false);
    t.set('idle', 'error');
    expect(t.notifier.presented.map((n) => n.id)).toEqual(['m1/b']);
    const stored = (await t.storage.getItem(NOTIFICATIONS_KEY))!;
    t.service.stop();
    const next = await on({ stored });
    next.set('idle', 'waiting');
    expect(next.notifier.presented.map((n) => n.id)).toEqual(['m1/b']);
    await next.service.setEvent('finished', true);
    await next.service.setEvent('failed', false);
    await next.service.setEvent('needs-you', false);
    next.set('working', 'error');
    next.set('idle', 'waiting');
    expect(next.notifier.presented.map((n) => n.id)).toEqual(['m1/b', 'm1/a']);
    next.service.stop();
  });

  it('shows each change once, however often the machines are told again', async () => {
    const t = await on();
    t.set('idle');
    t.emitSame();
    t.emitSame();
    t.set('idle');
    await flush();
    expect(t.notifier.presented.map((n) => n.body)).toEqual(['Finished · mac']);
    t.service.stop();
  });

  it('in the foreground, says nothing of the session on screen, and does of the others', async () => {
    const t = await on({ tabs: { tabs: [{ machineId: 'm1', sessionId: 'a', title: 'Fix' }], active: 'm1/a' } });
    t.set('waiting', 'idle');
    await flush();
    expect(t.notifier.presented.map((n) => n.id)).toEqual(['m1/b']);
    t.service.stop();
  });

  it('in the background, says it of every session, the one last on screen too', async () => {
    const t = await on({ tabs: { tabs: [{ machineId: 'm1', sessionId: 'a', title: 'Fix' }], active: 'm1/a' } });
    t.background();
    t.set('waiting', 'error');
    await flush();
    expect(t.notifier.presented.map((n) => [n.id, n.body])).toEqual([
      ['m1/a', 'Needs you · mac'],
      ['m1/b', 'Stopped with an error · mac'],
    ]);
    t.service.stop();
  });

  it('a change while off is not shown later when turned on', async () => {
    const t = setup();
    await t.service.start();
    t.set('idle');
    await t.service.setEnabled(true);
    t.emitSame();
    await flush();
    expect(t.notifier.presented).toEqual([]);
    t.service.stop();
  });
});

describe('with push from the machine on', () => {
  /** The shared record of what was shown, push's or the local ones'. */
  const ledger = (shown: string[]) => {
    const set = new Set(shown);
    return { set, seen: (key: string) => set.has(key), mark: (key: string) => void set.add(key) };
  };

  it('shows a session’s change once: not when push showed it, and marks the ones it shows', async () => {
    const t = setup();
    const shown = ledger(['a|waiting']);
    t.service.setDedupe(shown);
    await t.service.start();
    await t.service.setEnabled(true);
    t.set('waiting', 'error');
    await flush();
    expect(t.notifier.presented.map((n) => n.id)).toEqual(['m1/b']);
    expect([...shown.set]).toEqual(['a|waiting', 'b|error']);
    t.service.stop();
  });

  it('without push (no record), shows as before', async () => {
    const t = setup();
    t.service.setDedupe(null);
    await t.service.start();
    await t.service.setEnabled(true);
    t.set('waiting', 'error');
    await flush();
    expect(t.notifier.presented.map((n) => n.id)).toEqual(['m1/a', 'm1/b']);
    t.service.stop();
  });

  it('opens a pushed notification’s session through the shell, local notifications on or off', async () => {
    const t = setup();
    await t.service.start();
    const opened: TapTarget[] = [];
    t.service.routeTaps((target) => opened.push(target));
    t.service.tap({ machineId: 'm1', sessionId: 'a', title: 'Fix' });
    t.service.tap({ machineId: 'gone', sessionId: 'a', title: 'Fix' });
    expect(opened).toEqual([{ machineId: 'm1', sessionId: 'a', title: 'Fix' }]);
    t.service.stop();
  });
});

describe('tapping a notification', () => {
  /** Kept on and allowed: taps are heard from the start. */
  const keptOn = () => {
    const t = setup({ stored: JSON.stringify({ enabled: true }) });
    t.notifier.granted = 'granted';
    return t;
  };

  it('is not listened for while notifications were never turned on (the module stays unloaded)', async () => {
    const t = setup();
    await t.service.start();
    const opened: TapTarget[] = [];
    t.service.routeTaps((target) => opened.push(target));
    t.notifier.tapped({ machineId: 'm1', sessionId: 'b', title: 'Docs' });
    expect(opened).toEqual([]);
    // Turned on: heard from then on.
    await t.service.setEnabled(true);
    t.notifier.tapped({ machineId: 'm1', sessionId: 'b', title: 'Docs' });
    expect(opened).toEqual([{ machineId: 'm1', sessionId: 'b', title: 'Docs' }]);
    t.service.stop();
  });

  it('opens that session’s tab through the shell’s handler', async () => {
    const t = keptOn();
    await t.service.start();
    const opened: TapTarget[] = [];
    const stop = t.service.routeTaps((target) => opened.push(target));
    t.notifier.tapped({ machineId: 'm1', sessionId: 'b', title: 'Docs' });
    expect(opened).toEqual([{ machineId: 'm1', sessionId: 'b', title: 'Docs' }]);
    stop();
    t.service.stop();
  });

  it('keeps a tap that came before the shell (the app opened by it) until the shell takes it, once', async () => {
    const t = keptOn();
    await t.service.start();
    t.notifier.tapped({ machineId: 'm1', sessionId: 'a', title: 'Fix' });
    const opened: TapTarget[] = [];
    const stop = t.service.routeTaps((target) => opened.push(target));
    expect(opened).toEqual([{ machineId: 'm1', sessionId: 'a', title: 'Fix' }]);
    stop();
    const again: TapTarget[] = [];
    t.service.routeTaps((target) => again.push(target));
    expect(again).toEqual([]);
    t.service.stop();
  });

  it('ignores a tap for a machine no longer on this phone', async () => {
    const t = keptOn();
    await t.service.start();
    const opened: TapTarget[] = [];
    t.service.routeTaps((target) => opened.push(target));
    t.notifier.tapped({ machineId: 'gone', sessionId: 'a', title: 'Fix' });
    expect(opened).toEqual([]);
    t.service.stop();
  });

  it('notifies a change that happened while the machine was out of reach', async () => {
    const env = setup({ foreground: false });
    await env.service.start();
    await env.service.setEnabled(true);
    env.set('working');
    env.notifier.presented.length = 0;
    // The tunnel dropped: the machine is no longer listed as connected.
    env.offline();
    env.set('idle');
    // Back on: the session finished while the phone was away.
    env.online();
    env.set('idle');
    expect(env.notifier.presented.length).toBeGreaterThanOrEqual(1);
  });
});
