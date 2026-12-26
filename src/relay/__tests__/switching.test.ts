import { parseTunnel, withTunnel } from '../switching';
import type { RelayConnection, RelayListener, RelayTransport } from '../transport';

const LINK = 'https://tunnel.example.com/' + 'a'.repeat(64) + '/';

function fakeSocket() {
  const sent: string[] = [];
  let closed = false;
  const socket = {
    readyState: 0,
    onopen: null as null | (() => void),
    onmessage: null as null | ((event: { data: unknown }) => void),
    onclose: null as null | (() => void),
    onerror: null as null | (() => void),
    send: (text: string) => {
      sent.push(text);
    },
    close: () => {
      closed = true;
      socket.readyState = 3;
    },
  };
  return {
    socket,
    sent,
    isClosed: () => closed,
    open: () => {
      socket.readyState = 1;
      socket.onopen?.();
    },
    serve: (message: Record<string, unknown>) => socket.onmessage?.({ data: JSON.stringify(message) }),
    drop: () => socket.onclose?.(),
  };
}

class FakeNative implements RelayTransport {
  calls = 0;
  listener: RelayListener | null = null;
  sent: Record<string, unknown>[] = [];
  closed = false;

  connectTailnet(_host: string, _port: number, listener: RelayListener): RelayConnection {
    this.calls++;
    this.listener = listener;
    return {
      send: (message) => {
        this.sent.push(message);
      },
      close: () => {
        this.closed = true;
      },
    };
  }
  connectPaired(): RelayConnection {
    throw new Error('not used');
  }
  pair(): never {
    throw new Error('not used');
  }
}

describe('tunnel links', () => {
  it('reads the link the desktop shows, with or without a scheme or trailing slash', () => {
    const prefix = 'a'.repeat(64);
    expect(parseTunnel(`https://tunnel.example.com/${prefix}/`)).toEqual({ host: 'tunnel.example.com', prefix });
    expect(parseTunnel(`tunnel.example.com/${prefix}`)).toEqual({ host: 'tunnel.example.com', prefix });
    expect(parseTunnel('https://tunnel.example.com/')).toBeNull();
    expect(parseTunnel('https://tunnel.example.com/' + 'a'.repeat(63) + '/')).toBeNull();
    expect(parseTunnel('not a link')).toBeNull();
    for (const host of ['a. example', 'foo@bar', 'a..b', 'foo:65536', 'abc#bar']) {
      expect(parseTunnel('https://' + host + '/' + prefix)).toBeNull();
    }
    expect(parseTunnel('http://public.example/' + prefix)).toBeNull();
  });
});

describe('automatic route switching', () => {
  it('dials the local route first and uses it when it answers', () => {
    const native = new FakeNative();
    const transport = withTunnel(native, { tunnel: () => parseTunnel(LINK), fallbackAfterMs: 10_000 });
    const seen: string[] = [];
    transport.connectTailnet('box', 47471, {
      onConnected: () => seen.push('connected'),
      onMessage: () => undefined,
      onClosed: () => seen.push('closed'),
    });
    native.listener?.onConnected({ type: 'hello', version: 1 });
    native.listener?.onMessage({ type: 'sessions', sessions: [] });
    expect(native.calls).toBe(1);
    expect(seen).toEqual(['connected']);
  });

  it('falls back to the tunnel websocket when the local route fails, speaking the same protocol', () => {
    const native = new FakeNative();
    const sockets: ReturnType<typeof fakeSocket>[] = [];
    const transport = withTunnel(native, { tunnel: () => parseTunnel(LINK), fallbackAfterMs: 10_000, socket: (url) => {
      expect(url).toBe(`wss://tunnel.example.com/${'a'.repeat(64)}/ws`);
      const fake = fakeSocket();
      sockets.push(fake);
      return fake.socket as unknown as WebSocket;
    } });
    const messages: Record<string, unknown>[] = [];
    let connected = false;
    transport.connectTailnet('box', 47471, {
      onConnected: () => {
        connected = true;
      },
      onMessage: (message) => messages.push(message),
      onClosed: () => undefined,
    });
    // The local dial could not reach it.
    native.listener?.onClosed('unreachable');
    expect(sockets).toHaveLength(1);
    sockets[0].open();
    expect(JSON.parse(sockets[0].sent[0])).toEqual({ type: 'hello', version: 1 });
    sockets[0].serve({ type: 'hello', version: 1 });
    expect(connected).toBe(true);
    sockets[0].serve({ type: 'sessions', sessions: [] });
    expect(messages).toEqual([{ type: 'sessions', sessions: [] }]);
  });

  it('switches to the tunnel when the local dial hangs', () => {
    jest.useFakeTimers();
    try {
      const native = new FakeNative();
      let dialed = 0;
      const transport = withTunnel(native, { tunnel: () => parseTunnel(LINK), fallbackAfterMs: 20, socket: () => {
        dialed++;
        return fakeSocket().socket as unknown as WebSocket;
      } });
      transport.connectTailnet('box', 47471, { onConnected: () => undefined, onMessage: () => undefined, onClosed: () => undefined });
      expect(dialed).toBe(0);
      jest.advanceTimersByTime(25);
      expect(dialed).toBe(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('stays local when no tunnel is configured', () => {
    const native = new FakeNative();
    let dialed = 0;
    const transport = withTunnel(native, { tunnel: () => null, fallbackAfterMs: 20, socket: () => {
      dialed++;
      return fakeSocket().socket as unknown as WebSocket;
    } });
    let closed = false;
    transport.connectTailnet('box', 47471, {
      onConnected: () => undefined,
      onMessage: () => undefined,
      onClosed: () => {
        closed = true;
      },
    });
    native.listener?.onClosed('unreachable');
    expect(dialed).toBe(0);
    expect(closed).toBe(true);
  });

  it('tries the LAN address the machine reported before the paired host, and the tunnel last', () => {
    const dialed: string[] = [];
    const native: RelayTransport = {
      connectTailnet(_host, _port, listener) {
        dialed.push(_host);
        // Both fail at once: the second falls through to the tunnel.
        setTimeout(() => listener.onClosed('unreachable'), 0);
        return { send: () => undefined, close: () => undefined };
      },
      connectPaired() {
        throw new Error('not used');
      },
      pair(): never {
        throw new Error('not used');
      },
    };
    const sockets: ReturnType<typeof fakeSocket>[] = [];
    const transport = withTunnel(native, {
      tunnel: () => parseTunnel(LINK),
      fallbackAfterMs: 10_000,
      lanHosts: () => ['192.168.43.7'],
      socket: (url) => {
        expect(url).toBe(`wss://tunnel.example.com/${'a'.repeat(64)}/ws`);
        const fake = fakeSocket();
        sockets.push(fake);
        return fake.socket as unknown as WebSocket;
      },
    });
    transport.connectTailnet('box', 47471, { onConnected: () => undefined, onMessage: () => undefined, onClosed: () => undefined });
    return new Promise<void>((resolve) => {
      setTimeout(() => {
        expect(dialed).toEqual(['192.168.43.7', 'box']);
        expect(sockets.length).toBe(1);
        resolve();
      }, 20);
    });
  });
});
