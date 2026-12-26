import { act, renderHook } from '@testing-library/react-native';

import { draftKey } from '../../conversation/drafts';
import { appDrafts } from '../../conversation/ui/appDrafts';
import { MemoryStorage } from '../../machines/store';
import type { RelayMessage } from '../../relay/protocol';
import { TabStore } from '../../state/tabs';
import { useOverlays } from '../overlays';
import { useSessionOpening, type SessionHosts } from '../sessionOpening';
import type { SessionRowData, WorkspaceData } from '../sidebar';

const row = (id: string, over: Partial<SessionRowData> = {}): SessionRowData => ({
  key: `box/${id}`,
  machineId: 'box',
  machineName: 'Workstation',
  session: { id, title: `Title ${id}`, cwd: '/home/me/shop', state: 'idle' },
  mark: null as unknown as SessionRowData['mark'],
  tab: false,
  active: false,
  ...over,
});

const workspace = (rows: SessionRowData[]): WorkspaceData => ({
  key: 'box:/home/me/shop',
  machineId: 'box',
  machineName: 'Workstation',
  root: '/home/me/shop',
  name: 'shop',
  rows,
  activity: { needsYou: 0, working: 0 },
  active: false,
});

async function setup() {
  const tabs = await TabStore.load(new MemoryStorage());
  const sent: RelayMessage[] = [];
  const client = {
    host: 'box',
    port: 47471,
    open: jest.fn(async (_cwd: string): Promise<string> => 'new-1'),
    send: jest.fn((message: RelayMessage) => void sent.push(message)),
  };
  const source: SessionHosts = { client: (id) => (id === 'box' ? client : undefined) };
  const closeDrawer = jest.fn();
  const { result, rerender } = await renderHook(
    ({ shown }: { shown: boolean }) => {
      const overlays = useOverlays();
      return { overlays, sessions: useSessionOpening({ source, tabs, shown, overlays, closeDrawer }) };
    },
    { initialProps: { shown: false } },
  );
  const holdGuard = async () => {
    const held: (() => void)[] = [];
    await act(async () => result.current.overlays.registerGuard((go) => (held.push(go), true)));
    return held;
  };
  return { tabs, sent, client, closeDrawer, holdGuard, rerender, sessions: () => result.current.sessions, overlays: () => result.current.overlays };
}

describe('opening a session', () => {
  it('shows its tab, closing the drawer and the overlay and clearing what was said', async () => {
    const env = await setup();
    await act(async () => {
      env.sessions().say('Nothing to continue');
      env.overlays().replace({ kind: 'notices' });
    });
    expect(env.sessions().info).toBe('Nothing to continue');
    await act(async () => env.sessions().open('box', 's1', 'One', '/home/me/shop'));
    expect(env.tabs.snapshot()).toEqual({ tabs: [{ machineId: 'box', sessionId: 's1', title: 'One', cwd: '/home/me/shop' }], active: 'box/s1' });
    expect(env.closeDrawer).toHaveBeenCalledTimes(1);
    expect(env.overlays().overlay).toBeNull();
    expect(env.sessions().info).toBe('');
  });

  it('changes nothing until the unsaved-changes guard lets go', async () => {
    const env = await setup();
    await act(async () => env.overlays().openConfig({ kind: 'profiles', machineId: 'box' }));
    const held = await env.holdGuard();
    await act(async () => env.sessions().open('box', 's1', 'One'));
    expect(env.tabs.snapshot().tabs).toEqual([]);
    expect(env.closeDrawer).not.toHaveBeenCalled();
    expect(env.overlays().overlay?.kind).toBe('config');
    await act(async () => held[0]());
    expect(env.tabs.snapshot().active).toBe('box/s1');
    expect(env.closeDrawer).toHaveBeenCalledTimes(1);
    expect(env.overlays().overlay).toBeNull();
  });

  it('keeps `open` the same function between renders', async () => {
    const env = await setup();
    const before = env.sessions().open;
    await act(async () => env.sessions().say('again'));
    expect(env.sessions().open).toBe(before);
  });
});

describe('the new-session form', () => {
  it('shows with no tab active, and starts again each time a machine is asked for', async () => {
    const env = await setup();
    env.tabs.open({ machineId: 'box', sessionId: 's1', title: 'One' });
    expect(env.sessions().form).toBeNull();
    await act(async () => env.sessions().compose('box'));
    expect(env.tabs.snapshot().active).toBeNull();
    expect(env.closeDrawer).toHaveBeenCalledTimes(1);
    const first = env.sessions().form!;
    expect(first.machineId).toBe('box');
    await act(async () => env.sessions().compose('box'));
    expect(env.sessions().form!.machineId).toBe('box');
    expect(env.sessions().form!.key).not.toBe(first.key);
  });

  it('asked for with no machine, keeps the form already open', async () => {
    const env = await setup();
    await act(async () => env.sessions().compose());
    const first = env.sessions().form!;
    expect(first.machineId).toBeUndefined();
    await act(async () => env.sessions().compose());
    expect(env.sessions().form!.key).toBe(first.key);
  });

  it('carries the folder asked for, and none on a machine asked for alone', async () => {
    const env = await setup();
    await act(async () => env.sessions().compose('box', '/home/me/shop'));
    expect(env.sessions().form).toMatchObject({ machineId: 'box', cwd: '/home/me/shop' });
    await act(async () => env.sessions().compose('box'));
    expect(env.sessions().form!.cwd).toBeUndefined();
  });

  it('asked for with no machine over a form open on one, keeps that form; from the home it starts fresh', async () => {
    const env = await setup();
    await act(async () => env.sessions().compose('box', '/home/me/shop'));
    const first = env.sessions().form!;
    await act(async () => env.sessions().compose());
    expect(env.sessions().form).toEqual(first);
    await act(async () => env.sessions().leaveForm());
    await act(async () => env.sessions().compose());
    expect(env.sessions().form).toMatchObject({ key: 'new', machineId: undefined, cwd: undefined });
  });

  it('waits for the guard', async () => {
    const env = await setup();
    env.tabs.open({ machineId: 'box', sessionId: 's1', title: 'One' });
    const held = await env.holdGuard();
    await act(async () => env.sessions().compose('box'));
    expect(env.sessions().form).toBeNull();
    expect(env.tabs.snapshot().active).toBe('box/s1');
    await act(async () => held[0]());
    expect(env.sessions().form?.machineId).toBe('box');
    expect(env.tabs.snapshot().active).toBeNull();
  });

  it('ends when a tab shows, not coming back once none does, and when left', async () => {
    const env = await setup();
    await act(async () => env.sessions().compose());
    await env.rerender({ shown: true });
    expect(env.sessions().form).toBeNull();
    await env.rerender({ shown: false });
    expect(env.sessions().form).toBeNull();
    await act(async () => env.sessions().compose());
    expect(env.sessions().form).not.toBeNull();
    await act(async () => env.sessions().leaveForm());
    expect(env.sessions().form).toBeNull();
  });

  it('hands its text over as the draft of the session it started, then shows it', async () => {
    const env = await setup();
    await act(async () => env.sessions().started('box', 'typed', '/home/me/shop', 'Fix the build'));
    expect(appDrafts().get(draftKey('box:47471', 'typed'))?.text).toBe('Fix the build');
    expect(env.tabs.snapshot()).toEqual({ tabs: [{ machineId: 'box', sessionId: 'typed', title: 'shop', cwd: '/home/me/shop' }], active: 'box/typed' });
    await act(async () => env.sessions().started('box', 'empty', '/home/me/shop', ''));
    expect(appDrafts().get(draftKey('box:47471', 'empty'))).toBeNull();
    expect(env.tabs.snapshot().active).toBe('box/empty');
  });
});

describe('starting in a folder', () => {
  it('closes the overlay, starts it there and shows it under the folder’s name', async () => {
    const env = await setup();
    await act(async () => env.overlays().open({ kind: 'palette' }));
    await act(async () => env.sessions().startIn('box', '/home/me/shop'));
    expect(env.client.open.mock.calls).toEqual([['/home/me/shop']]);
    expect(env.overlays().overlay).toBeNull();
    expect(env.tabs.snapshot()).toEqual({ tabs: [{ machineId: 'box', sessionId: 'new-1', title: 'shop', cwd: '/home/me/shop' }], active: 'box/new-1' });
  });

  it('says why it could not, opening no tab; the next session opened clears it', async () => {
    const env = await setup();
    env.client.open.mockRejectedValueOnce(new Error('no such folder'));
    await act(async () => env.sessions().startIn('box', '/nope'));
    expect(env.sessions().error).toBe("Couldn't start a session: no such folder");
    env.client.open.mockResolvedValueOnce('');
    await act(async () => env.sessions().startIn('box', '/home/me/shop'));
    expect(env.sessions().error).toBe("Couldn't start a session: The machine didn’t say which session it started.");
    expect(env.tabs.snapshot().tabs).toEqual([]);
    await act(async () => env.sessions().open('box', 's1', 'One'));
    expect(env.sessions().error).toBe('');
  });

  it('does nothing on a machine that is gone', async () => {
    const env = await setup();
    await act(async () => env.sessions().startIn('desk', '/home/me'));
    expect(env.client.open).not.toHaveBeenCalled();
    expect(env.sessions().error).toBe('');
    expect(env.tabs.snapshot().tabs).toEqual([]);
  });
});

describe('switching workspace', () => {
  it('shows its active session, else its first open tab, else its first session', async () => {
    const env = await setup();
    const go = async (rows: SessionRowData[]) => {
      await act(async () => env.sessions().switchTo(workspace(rows)));
      return env.tabs.snapshot().active;
    };
    expect(await go([row('a'), row('b', { tab: true }), row('c', { tab: true, active: true })])).toBe('box/c');
    expect(await go([row('a'), row('b', { tab: true })])).toBe('box/b');
    expect(await go([row('a'), row('d')])).toBe('box/a');
  });

  it('with no session, asks for a new one on its machine, in its folder', async () => {
    const env = await setup();
    await act(async () => env.sessions().switchTo(workspace([])));
    expect(env.sessions().form).toMatchObject({ machineId: 'box', cwd: '/home/me/shop' });
    expect(env.client.open).not.toHaveBeenCalled();
  });
});

describe('ending a session', () => {
  it('asks its machine to close it, then closes its tab and the question', async () => {
    const env = await setup();
    env.tabs.open({ machineId: 'box', sessionId: 's1', title: 'One' });
    await act(async () => env.overlays().replace({ kind: 'end', key: 'box/s1' }));
    await act(async () => env.sessions().end('box/s1'));
    expect(env.sent).toEqual([{ type: 'close', session: 's1' }]);
    expect(env.tabs.snapshot().tabs).toEqual([]);
    expect(env.overlays().overlay).toBeNull();
  });

  it('keeps the tab and says why in the question when it could not be asked', async () => {
    const env = await setup();
    env.tabs.open({ machineId: 'box', sessionId: 's1', title: 'One' });
    env.tabs.open({ machineId: 'desk', sessionId: 's2', title: 'Two' });
    env.client.send.mockImplementationOnce(() => {
      throw new Error('Not connected');
    });
    await act(async () => env.sessions().end('box/s1'));
    expect(env.overlays().overlay).toEqual({ kind: 'end', key: 'box/s1', error: 'Not connected' });
    await act(async () => env.sessions().end('desk/s2'));
    expect(env.overlays().overlay).toEqual({ kind: 'end', key: 'desk/s2', error: 'This machine is gone.' });
    expect(env.tabs.snapshot().tabs).toHaveLength(2);
  });

  it('only closes the question for a tab already gone', async () => {
    const env = await setup();
    await act(async () => env.overlays().replace({ kind: 'end', key: 'box/s9' }));
    await act(async () => env.sessions().end('box/s9'));
    expect(env.sent).toEqual([]);
    expect(env.overlays().overlay).toBeNull();
  });
});
