import { FakeClock } from '../../testing/fakeClock';
import { connectedRelay, fakeRelay, flush } from '../../testing/relayHarness';

describe('the connection', () => {
  it('tries again with backoff for as long as it runs: unreachable while it fails, connecting after a drop', async () => {
    const clock = new FakeClock();
    const relay = fakeRelay({}, { clock });
    relay.host.reachable = false;
    const dials = () => relay.transport.connections.length;
    await flush();
    expect(relay.states).toEqual(['connecting', 'unreachable']);

    // A machine that can't be reached stays so while it is tried again, backing off
    // 5 s, 10 s, 20 s, 40 s, then every 60 s.
    const delays = [5000, 10000, 20000, 40000, 60000, 60000];
    for (let attempt = 0; attempt < 6; attempt++) {
      const before = dials();
      const delay = delays[attempt];
      clock.advance(delay - 1);
      await flush();
      expect(dials()).toBe(before);
      clock.advance(1);
      await flush();
      expect(dials()).toBe(before + 1);
      expect(relay.client.state).toBe('unreachable');
    }
    expect(relay.states).toEqual(['connecting', 'unreachable']);

    relay.host.reachable = true;
    clock.advance(60000);
    await flush();
    expect(relay.client.state).toBe('connected');

    // A connection that ends shows connecting while it is tried again.
    relay.host.reachable = false;
    relay.host.dropAll('host went away');
    expect(relay.client.state).toBe('connecting');
    const before = dials();
    clock.advance(4999);
    await flush();
    expect(dials()).toBe(before);
    clock.advance(1);
    await flush();
    expect(dials()).toBe(before + 1);
    expect(relay.client.state).toBe('unreachable');
    // The retries after a drop keep backing off too: 10 s, then 20 s.
    clock.advance(9999);
    await flush();
    expect(dials()).toBe(before + 1);
    clock.advance(1);
    await flush();
    expect(dials()).toBe(before + 2);
    clock.advance(19999);
    await flush();
    expect(dials()).toBe(before + 2);
    clock.advance(1);
    await flush();
    expect(dials()).toBe(before + 3);
  });

  it('reports refused with the host’s reason when it refuses the connection, and dials no more once closed', async () => {
    const clock = new FakeClock();
    const relay = fakeRelay({}, { clock });
    relay.host.refuseWith = 'device list unreadable';
    await flush();
    expect(relay.client.state).toBe('refused');
    expect(relay.client.closeReason).toBe('device list unreadable');

    relay.client.close();
    expect(relay.client.state).toBe('closed');
    clock.advance(60000);
    await flush();
    expect(relay.transport.connections).toHaveLength(1);
  });

  it('rejects a request at once while not connected, sending nothing', async () => {
    const relay = fakeRelay();
    await expect(relay.client.list()).rejects.toMatchObject({ kind: 'not-connected' });
    expect(relay.wire()).toEqual([]);
  });
});

describe('what the host sends', () => {
  it('reaches the subscribers: the sessions answer, later lists, events and detaches, until they stop listening', async () => {
    const relay = await connectedRelay();
    const seen: Record<string, unknown>[] = [];
    const stop = relay.client.subscribe((message) => seen.push(message));
    const sessions = [{ id: 's-1', title: 'Fix login', state: 'waiting', since: 5 }];
    relay.host.sessions = sessions;
    const listed = relay.client.list();
    expect(relay.last()).toEqual({ type: 'list' });
    await expect(listed).resolves.toEqual(sessions);

    relay.conn().deliver({ type: 'event', session: 's-1', record: { type: 'agent_start' } });
    relay.conn().deliver({ type: 'detached', session: 's-1', reason: 'closed' });
    stop();
    relay.host.setSessions([]);

    expect(seen).toEqual([
      { type: 'sessions', sessions },
      { type: 'event', session: 's-1', record: { type: 'agent_start' } },
      { type: 'detached', session: 's-1', reason: 'closed' },
    ]);
    expect(relay.client.sessions).toEqual([]);
  });

  it('keeps a session’s hibernated flag, and leaves it out when the host does', async () => {
    const relay = await connectedRelay();
    relay.conn().deliver({
      type: 'sessions',
      sessions: [
        { id: 'asleep', title: 'Asleep', state: 'idle', hibernated: true },
        { id: 'awake', title: 'Awake', state: 'idle' },
        { id: 'odd', title: 'Odd', hibernated: 'yes' },
      ],
    });
    expect(relay.client.sessions).toEqual([
      { id: 'asleep', title: 'Asleep', state: 'idle', hibernated: true },
      { id: 'awake', title: 'Awake', state: 'idle' },
      { id: 'odd', title: 'Odd' },
    ]);
  });
});
