// Automatic route switching: a machine is dialed over the local/tailnet route
// first (native TLS with its pinned key); when that route cannot connect, the
// same relay is reached through the machine's tunnel (Cloudflare Tunnel, over
// the phone access prefix) with the WebSocket transport. Whichever answers
// carries the same protocol and the same access.

import type { PairedHost, RelayConnection, RelayListener, RelayTransport } from './transport';
import { WebSocketConnection, type SocketFactory } from './webSocketTransport';

/** A tunnel link as the desktop's Remote access page shows it: `https://host/<prefix>/`. */
export interface TunnelLink {
  host: string;
  prefix: string;
}

const TUNNEL = /^(?:https:\/\/)?([a-z0-9.-]+|\[::1\])(?::(\d{1,5}))?\/([a-f0-9]{64})\/?$/i;

export function parseTunnel(text: string): TunnelLink | null {
  const match = TUNNEL.exec(text.trim());
  if (!match) return null;
  const [, domain, port, prefix] = match;
  if (domain !== '[::1]' && (domain.length > 253 || domain.split('.').some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)))) return null;
  if (port && (+port < 1 || +port > 65535)) return null;
  return { host: domain.toLowerCase() + (port ? ':' + port : ''), prefix };
}

export interface SwitchOptions {
  /** The tunnel link to fall back to; `null` when none is set (local only). */
  tunnel: () => TunnelLink | null;
  /** Overridden in tests. */
  socket?: SocketFactory;
  /** How long a local dial may take before the tunnel is tried as well. */
  fallbackAfterMs?: number;
}

// A local dial that is not answering is given up on quickly: off the LAN
// the native dial hangs, and the tunnel answers in a second or two.
const FALLBACK_AFTER_MS = 2500;

/**
 * `transport` (the native dial) with a tunnel fallback: a connection whose
 * local route fails to come up moves to the tunnel on its own, and one that
 * was on the tunnel moves back to the local route when a retry dials and the
 * local route answers.
 */
export function withTunnel(transport: RelayTransport, options: SwitchOptions): RelayTransport {
  const fallbackAfter = options.fallbackAfterMs ?? FALLBACK_AFTER_MS;
  const dialTunnel = (tunnel: TunnelLink, listener: RelayListener): RelayConnection =>
    new WebSocketConnection(tunnelUrl(tunnel), listener, options.socket);

  const relay = (
    local: (l: RelayListener) => RelayConnection,
    listener: RelayListener,
  ): RelayConnection => {
    let current: RelayConnection | null = null;
    let connected = false;
    let switched = false;
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const clear = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };

    const proxy: RelayConnection = {
      send: (message) => current?.send(message),
      close: () => {
        closed = true;
        clear();
        current?.close();
      },
    };

    const listen = (viaTunnel: boolean): RelayListener => ({
      onConnected: (hello) => {
        if (closed) return;
        clear();
        connected = true;
        switched = viaTunnel;
        listener.onConnected(hello);
      },
      onMessage: (message) => {
        if (!closed) listener.onMessage(message);
      },
      onClosed: (reason) => {
        if (closed) return;
        clear();
        const wasConnected = connected;
        connected = false;
        // A route that never came up falls through to the tunnel when one is
        // set; a connection that was up is reported closed, and the client
        // retries (dialing the local route first again).
        const tunnel = options.tunnel();
        if (!wasConnected && !viaTunnel && tunnel) {
          switched = true;
          current = dialTunnel(tunnel, listen(true));
          return;
        }
        closed = true;
        listener.onClosed(reason);
      },
    });

    current = local(listen(false));
    // A local dial that hangs (a phone off the LAN, the machine asleep) would
    // otherwise wait out the native dial's own timeout.
    timer = setTimeout(() => {
      timer = null;
      const tunnel = options.tunnel();
      if (!closed && !connected && !switched && tunnel) {
        current?.close();
        switched = true;
        current = dialTunnel(tunnel, listen(true));
      }
    }, fallbackAfter);
    return proxy;
  };

  return {
    connectTailnet: (host, port, listener) => relay((l) => transport.connectTailnet(host, port, l), listener),
    connectPaired: (paired: PairedHost, listener) => relay((l) => transport.connectPaired(paired, l), listener),
    pair: (link, deviceName, listener) => transport.pair(link, deviceName, listener),
  };
}

function tunnelUrl(tunnel: TunnelLink): string {
  const scheme = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(tunnel.host) ? 'ws' : 'wss';
  return `${scheme}://${tunnel.host}/${tunnel.prefix}/ws`;
}
