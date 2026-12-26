import { RelayClient, RETRY_MS } from '../../relay/client';
import { FakeHost, FakeTransport } from '../../relay/fakeTransport';
import { listTerminals } from '../../relay/terminals';
import { FakeClock } from '../../testing/fakeClock';
import { TOOLS_HELLO } from '../../testing/toolsHost';
import { TerminalSession, type TerminalSink } from '../session';
import { flush } from '../../testing/relayHarness';

class Screen implements TerminalSink {
  events: string[] = [];
  text = '';
  reset() {
    this.events.push('reset');
    this.text = '';
  }
  write(data: string) {
    this.events.push(`write`);
    this.text += data;
  }
}

async function setup() {
  const clock = new FakeClock();
  const transport = new FakeTransport({ schedule: (fn) => queueMicrotask(fn) });
  const host = transport.addHost('box', 47471, new FakeHost({ hello: TOOLS_HELLO, tools: { home: '/home/me' } }));
  const client = new RelayClient({ transport, host: 'box', port: 47471, clock });
  client.start();
  await flush();
  const screen = new Screen();
  const session = new TerminalSession({ relay: client, sink: screen, clock });
  const sent = (type: string) => transport.sent(type);
  return { clock, transport, host, client, screen, session, sent };
}

/** The host runs `terminal_open` at once, but its answers wait for `release`. */
function holdOpen(transport: FakeTransport) {
  const conn = transport.connections.at(-1)!;
  const answer = conn.onSend!;
  const held: (() => void)[] = [];
  conn.onSend = (message) => (message.type === 'terminal_open' ? held.push(() => answer(message)) : answer(message));
  return { release: () => held.splice(0).forEach((go) => go()) };
}

describe('TerminalSession', () => {
  it('opens a shell in a folder with its size and shows its prompt', async () => {
    const { session, screen, sent } = await setup();
    await session.open('/home/me/shop', 30, 90);
    await flush();
    expect(sent('terminal_open')).toEqual([{ type: 'terminal_open', id: expect.any(String), cwd: '/home/me/shop', rows: 30, cols: 90 }]);
    expect(session.state).toBe('attached');
    expect(session.terminal).toBe('t-1');
    expect(screen.text).toContain('me@box:~/shop$ ');
  });

  it('sends typed input as base64, and the shell echoes it and answers', async () => {
    const { session, screen, sent } = await setup();
    await session.open('~', 24, 80);
    await flush();
    session.input('echo hi\r');
    await flush();
    expect(sent('terminal_input').at(-1)).toEqual({ type: 'terminal_input', id: expect.any(String), terminal: 't-1', data: 'ZWNobyBoaQ0=' });
    expect(screen.text).toContain('echo hi\r\nhi\r\nme@box:~$ ');
  });

  it('debounces resizes into one terminal_resize', async () => {
    const { session, clock, sent } = await setup();
    await session.open('~', 24, 80);
    session.resize(25, 81);
    session.resize(26, 82);
    clock.advance(1000);
    expect(sent('terminal_resize')).toEqual([{ type: 'terminal_resize', id: expect.any(String), terminal: 't-1', rows: 26, cols: 82 }]);
  });

  it('re-attaches after the connection comes back: the screen resets and the recent output replays', async () => {
    const { session, screen, host, clock, sent } = await setup();
    await session.open('~', 24, 80);
    await flush();
    session.input('echo before\r');
    await flush();
    const before = screen.text;

    host.dropAll('network lost');
    await flush();
    expect(session.state).toBe('detached');
    session.input('lost\r'); // nothing to send it to
    expect(sent('terminal_input')).toHaveLength(1);

    clock.advance(RETRY_MS); // the client's retry wait
    await flush();
    expect(sent('terminal_attach')).toEqual([{ type: 'terminal_attach', id: expect.any(String), terminal: 't-1' }]);
    expect(session.state).toBe('attached');
    const last = screen.events.lastIndexOf('reset');
    expect(last).toBeGreaterThan(0);
    expect(screen.events.slice(last + 1)).toContain('write');
    expect(screen.text).toBe(before); // replayed, not doubled
    // The size goes again, at once, to the new controller.
    expect(sent('terminal_resize').at(-1)).toMatchObject({ terminal: 't-1', rows: 24, cols: 80 });
  });

  it('attaches to a shell another connection left running and shows what it printed', async () => {
    const env = await setup();
    // Another connection (the app before a restart) opens one and goes away.
    const other = new RelayClient({ transport: env.transport, host: 'box', port: 47471, clock: env.clock });
    other.start();
    await flush();
    const first = new TerminalSession({ relay: other, sink: new Screen(), clock: env.clock });
    await first.open('~', 24, 80);
    await flush();
    first.input('pwd\r');
    await flush();
    other.close();
    await flush();

    expect(await listTerminals(env.client)).toEqual([{ terminal: 't-1', cwd: '/home/me' }]);
    await env.session.attach('t-1');
    await flush();
    expect(env.session.state).toBe('attached');
    expect(env.sent('terminal_attach')).toEqual([{ type: 'terminal_attach', id: expect.any(String), terminal: 't-1' }]);
    expect(env.screen.events[0]).toBe('reset');
    expect(env.screen.text).toContain('pwd\r\n/home/me\r\nme@box:~$ ');
  });

  it('a shell already controlled elsewhere is refused with the host’s reason', async () => {
    const env = await setup();
    await env.session.open('~', 24, 80);
    const second = new TerminalSession({ relay: env.client, sink: new Screen(), clock: env.clock });
    await second.attach('t-1');
    expect(second.state).toBe('failed');
    expect(second.error).toBe('that terminal already has a controller');
  });

  it('a new screen for the same session gets what it showed so far, without asking the host', async () => {
    const env = await setup();
    await env.session.open('~', 24, 80);
    await flush();
    env.session.input('echo kept\r');
    await flush();
    const next = new Screen();
    env.session.setSink(next);
    expect(next.events[0]).toBe('reset');
    expect(next.text).toBe(env.screen.text);
    expect(env.sent('terminal_attach')).toEqual([]);
  });

  it('ends when the shell exits and is not re-attached', async () => {
    const { session, screen, host, clock, sent } = await setup();
    await session.open('~', 24, 80);
    await flush();
    session.input('exit\r');
    await flush();
    expect(session.state).toBe('exited');
    expect(screen.text).toContain('exit');
    host.dropAll();
    clock.advance(1000);
    await flush();
    expect(sent('terminal_attach')).toEqual([]);
  });

  it('close ends the shell there', async () => {
    const { session, host, sent } = await setup();
    await session.open('~', 24, 80);
    await flush();
    await session.close();
    expect(sent('terminal_close')).toEqual([{ type: 'terminal_close', id: expect.any(String), terminal: 't-1' }]);
    expect(session.state).toBe('closed');
    expect(host.tools.shell.list()).toEqual([]);
  });

  it('says why an open failed', async () => {
    const { session, host } = await setup();
    host.tools.shell.failOpen = 'too many terminal sessions';
    await session.open('~', 24, 80);
    expect(session.state).toBe('failed');
    expect(session.error).toBe('too many terminal sessions');
  });

  describe('while the shell is opening', () => {
    it('a close waits for the shell, then ends it there', async () => {
      const { session, host, transport, sent } = await setup();
      const slow = holdOpen(transport);
      void session.open('~', 24, 80);
      await flush();
      const closing = session.close();
      await flush();
      expect(sent('terminal_close')).toEqual([]);
      expect(session.state).toBe('opening');
      slow.release();
      await closing;
      expect(sent('terminal_close')).toEqual([{ type: 'terminal_close', id: expect.any(String), terminal: 't-1' }]);
      expect(session.state).toBe('closed');
      expect(host.tools.shell.list()).toEqual([]);
    });

    it('a close whose open is refused sends nothing and keeps the reason', async () => {
      const { session, host, transport, sent } = await setup();
      host.tools.shell.failOpen = 'too many terminal sessions';
      const slow = holdOpen(transport);
      void session.open('~', 24, 80);
      await flush();
      const closing = session.close();
      slow.release();
      await closing;
      expect(sent('terminal_close')).toEqual([]);
      expect(session.state).toBe('failed');
      expect(session.error).toBe('too many terminal sessions');
    });

    it('disposed, it ends the shell once it has opened, showing nothing', async () => {
      const { session, screen, host, transport, sent } = await setup();
      const slow = holdOpen(transport);
      void session.open('~', 24, 80);
      await flush();
      session.dispose();
      slow.release();
      await flush();
      expect(sent('terminal_close')).toEqual([{ type: 'terminal_close', id: expect.any(String), terminal: 't-1' }]);
      expect(host.tools.shell.list()).toEqual([]);
      expect(screen.events).toEqual([]);
    });

    it('closed and then disposed, it ends the shell once', async () => {
      const { session, host, transport, sent } = await setup();
      const slow = holdOpen(transport);
      void session.open('~', 24, 80);
      await flush();
      const closing = session.close();
      session.dispose();
      slow.release();
      await closing;
      await flush();
      expect(sent('terminal_close')).toHaveLength(1);
      expect(host.tools.shell.list()).toEqual([]);
    });

    it('an answer without its id fails the open', async () => {
      const { session, transport, sent } = await setup();
      const conn = transport.connections[0];
      conn.onSend = null;
      const opening = session.open('~', 24, 80);
      conn.deliver({ type: 'terminal_opened', id: sent('terminal_open')[0].id });
      await opening;
      expect(session.state).toBe('failed');
      expect(session.terminal).toBeNull();
      expect(session.error).toBe('the server sent an invalid reply');
    });

    it('a connection lost before the answer fails the open, and a waiting close sends nothing', async () => {
      const { session, host, transport, clock, sent } = await setup();
      holdOpen(transport);
      void session.open('~', 24, 80);
      await flush();
      const closing = session.close();
      host.dropAll('network lost');
      await closing;
      expect(session.state).toBe('failed');
      clock.advance(RETRY_MS);
      await flush();
      expect(sent('terminal_close')).toEqual([]);
      expect(sent('terminal_attach')).toEqual([]);
    });

    it('a connection lost right after the answer leaves it detached, and it re-attaches', async () => {
      const { session, transport, clock, client, sent } = await setup();
      const conn = transport.connections[0];
      const slow = holdOpen(transport);
      const opening = session.open('~', 24, 80);
      await flush();
      slow.release();
      const states: string[] = [];
      session.onChange(() => states.push(session.state));
      conn.drop('network lost');
      expect(client.state).not.toBe('connected');
      await opening;
      expect(states).toEqual(['detached']);
      clock.advance(RETRY_MS);
      await flush();
      expect(sent('terminal_attach')).toEqual([{ type: 'terminal_attach', id: expect.any(String), terminal: 't-1' }]);
      expect(session.state).toBe('attached');
    });
  });
});
