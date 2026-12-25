// The machine's tunnel link as the phone keeps it: the desktop's Remote access
// page shows `https://<tunnel host>/<prefix>/` while a Cloudflare Tunnel runs;
// pasted here, it lets this phone reach the machine through the tunnel when
// the local/tailnet route cannot be reached.

import type { KeyValueStorage } from './store';

export const TUNNEL_STORAGE_KEY = 'gentle-shell-mobile/tunnel/v1';

export interface TunnelStore {
  get(): string;
  set(link: string): Promise<void>;
  subscribe(listener: () => void): () => void;
}

export async function loadTunnel(storage: KeyValueStorage): Promise<TunnelStore> {
  let link = (await storage.getItem(TUNNEL_STORAGE_KEY)) ?? '';
  const listeners = new Set<() => void>();
  return {
    get: () => link,
    async set(next: string) {
      const value = next.trim();
      await storage.setItem(TUNNEL_STORAGE_KEY, value);
      link = value;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
