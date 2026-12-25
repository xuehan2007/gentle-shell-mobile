// The session relay over WebSocket: the phone reaches a machine through its
// phone access prefix (a Cloudflare Tunnel or any reverse proxy) by speaking
// the same relay protocol in WebSocket text frames. The server's `/ws` on the
// prefix bridges each frame to its own relay socket, so a connection here has
// the access of a program on that machine.

import type { RelayConnection, RelayListener } from './transport';

/** The WebSocket the transport dials; injectable so tests need no network. */
export type SocketFactory = (url: string) => WebSocket;

const WS_OPEN = 1;
const WS_CLOSED = 3;

/** Cloudflare drops an idle WebSocket; the relay's own `list` keeps it fed. */
const KEEPALIVE_MS = 20_000;

function isMessage(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * `ws(s)://host/<prefix>/ws`: the prefix is the 64-hex secret that the phone
 * access switch keeps (`<state>/web-prefix`), shown in the desktop's Remote
 * access page next to the tunnel address.
 */
export function tunnelSocketUrl(tunnel: string, prefix: string): string {
  const trimmed = tunnel.trim().replace(/^https?:\/\//i, '').replace(/^wss?:\/\//i, '');
  const base = trimmed.replace(/\/+$/, '');
  const cleanPrefix = prefix.trim().replace(/^\/+|\/+$/g, '');
  const scheme = /^(localhost|127\.0\.0\.1|\[::1\])/i.test(base) ? 'ws' : 'wss';
  return `${scheme}://${base}/${cleanPrefix}/ws`;
}

/** Whether `text` looks like a tunnel address (a host name with an optional port). */
export function isTunnelBlank(text: string): boolean {
  return text.trim() === '';
}

export class WebSocketConnection implements RelayConnection {
  private readonly socket: WebSocket;
  private closed = false;
  private keepalive: ReturnType<typeof setInterval> | null = null;

  constructor(url: string, listener: RelayListener, factory: SocketFactory = (u) => new WebSocket(u)) {
    const socket = factory(url);
    this.socket = socket;
    let connected = false;
    const send = (message: Record<string, unknown>) => {
      if (this.closed || socket.readyState !== WS_OPEN) return;
      try {
        socket.send(JSON.stringify(message));
      } catch {
        // The close handler reports it.
      }
    };
    socket.onopen = () => {
      // The relay's own `hello`: the server answers it with its hello, as it
      // would for any client on its relay socket.
      send({ type: 'hello', version: 1 });
    };
    socket.onmessage = (event: { data: unknown }) => {
      if (this.closed || typeof event.data !== 'string') return;
      let value: unknown;
      try {
        value = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!isMessage(value)) return;
      if (!connected) {
        if (value.type === 'hello') {
          connected = true;
          listener.onConnected(value);
        } else if (value.type === 'refused') {
          listener.onClosed(`refused: ${String(value.reason ?? '')}`);
          this.close();
        }
        return;
      }
      listener.onMessage(value);
    };
    socket.onerror = () => {
      // `onclose` follows.
    };
    socket.onclose = () => {
      this.clearKeepalive();
      if (this.closed) return;
      this.closed = true;
      listener.onClosed('the host closed the connection');
    };
    this.keepalive = setInterval(() => {
      if (connected) send({ type: 'list' });
    }, KEEPALIVE_MS);
  }

  private clearKeepalive(): void {
    if (this.keepalive !== null) clearInterval(this.keepalive);
    this.keepalive = null;
  }

  send(message: Record<string, unknown>): void {
    if (this.closed || this.socket.readyState !== WS_OPEN) {
      throw new Error('the connection is closed');
    }
    this.socket.send(JSON.stringify(message));
  }

  close(): void {
    this.clearKeepalive();
    if (this.closed) return;
    this.closed = true;
    if (this.socket.readyState !== WS_CLOSED) this.socket.close();
  }
}
