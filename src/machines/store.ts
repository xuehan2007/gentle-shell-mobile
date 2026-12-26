import { t } from '../i18n';
import { formatAddress, parseAddress } from './address';

export interface Machine {
  id: string;
  name: string;
  host: string;
  port: number;
  via?: string;
  /** `paired`: reached without Tailscale, over TLS with this phone's key and the host's key pinned. */
  kind?: 'paired';
  fingerprint?: string;
  /** LAN IPv4 addresses this machine last reported in its hello, tried before the paired host. */
  lan?: string[];
}

export interface PairedEntry {
  name: string;
  host: string;
  port: number;
  fingerprint: string;
}

export interface HostListed {
  name: string;
  host: string;
  port: number;
}

const at = (m: { host: string; port: number }) => `${m.host}:${m.port}`;

export interface KeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

export const STORAGE_KEY = 'gentle-shell-mobile/machines/v1';

export class MemoryStorage implements KeyValueStorage {
  private readonly items = new Map<string, string>();
  async getItem(key: string): Promise<string | null> {
    return this.items.get(key) ?? null;
  }
  async setItem(key: string, value: string): Promise<void> {
    this.items.set(key, value);
  }
}

/** `storage` with every key under `scope`: lists kept apart never see each other. */
export function scopedStorage(storage: KeyValueStorage, scope: string): KeyValueStorage {
  return {
    getItem: (key) => storage.getItem(`${scope}/${key}`),
    setItem: (key, value) => storage.setItem(`${scope}/${key}`, value),
  };
}

let counter = 0;
const defaultId = () => `m-${Date.now().toString(36)}-${(counter++).toString(36)}`;

function readMachines(raw: string | null): Machine[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value
      .filter(
        (m): m is Machine =>
          !!m && typeof m.id === 'string' && typeof m.name === 'string' && typeof m.host === 'string' && typeof m.port === 'number',
      )
      // A paired entry without its pinned key could never be reached safely.
      .filter((m) => m.kind !== 'paired' || (typeof m.fingerprint === 'string' && m.fingerprint.startsWith('SHA256:')))
      .map((m) => {
        const machine: Machine = { id: m.id, name: m.name, host: m.host, port: m.port };
        if (typeof m.via === 'string') machine.via = m.via;
        if (m.kind === 'paired') {
          machine.kind = 'paired';
          machine.fingerprint = m.fingerprint;
        }
        if (Array.isArray(m.lan)) {
          const lan = (m.lan as unknown[]).filter((ip): ip is string => typeof ip === 'string' && /^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip));
          if (lan.length) machine.lan = lan;
        }
        return machine;
      });
  } catch {
    return [];
  }
}

export class MachineStore {
  private list: Machine[];
  private readonly listeners = new Set<() => void>();
  /** Host syncs, one after another (each reads the list the last one saved). */
  private syncing: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly storage: KeyValueStorage,
    private readonly newId: () => string,
    machines: Machine[],
    readonly fresh: boolean,
  ) {
    this.list = machines;
  }

  static async load(storage: KeyValueStorage, newId: () => string = defaultId): Promise<MachineStore> {
    const raw = await storage.getItem(STORAGE_KEY);
    return new MachineStore(storage, newId, readMachines(raw), raw === null);
  }

  get machines(): readonly Machine[] {
    return this.list;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async add({ name, address }: { name: string; address: string }): Promise<Machine> {
    const parsed = parseAddress(address);
    if (!parsed) throw new Error(t('native.machines.not_address', { address: address.trim() }));
    const taken = this.list.find((m) => m.host === parsed.host && m.port === parsed.port);
    if (taken) throw new Error(t('native.machines.address_taken', { name: taken.name, address: formatAddress(parsed) }));
    const machine: Machine = { id: this.newId(), name: name.trim() || parsed.host, ...parsed };
    await this.save([...this.list, machine]);
    return machine;
  }

  async addPaired({ name, host, port, fingerprint }: PairedEntry): Promise<Machine> {
    const same = this.list.find((m) => m.kind === 'paired' && m.fingerprint === fingerprint);
    const taken = this.list.find((m) => m !== same && m.host === host && m.port === port);
    if (taken) throw new Error(t('native.machines.address_taken', { name: taken.name, address: formatAddress({ host, port }) }));
    if (same) {
      const moved: Machine = { ...same, host, port };
      await this.save(this.list.map((m) => (m === same ? moved : m)));
      return moved;
    }
    const machine: Machine = { id: this.newId(), name: name.trim() || host, host, port, kind: 'paired', fingerprint };
    await this.save([...this.list, machine]);
    return machine;
  }

  /** Remember the LAN addresses a machine last reported (no-op when unchanged). */
  async setLan(id: string, lan: readonly string[]): Promise<void> {
    const machine = this.list.find((m) => m.id === id);
    if (!machine) return;
    const next = [...new Set(lan.filter((ip) => /^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)))];
    const same = (machine.lan ?? []).length === next.length && (machine.lan ?? []).every((ip, i) => ip === next[i]);
    if (same) return;
    await this.save(this.list.map((m) => (m.id === id ? { ...m, lan: next.length ? next : undefined } : m)));
  }

  async rename(id: string, name: string): Promise<void> {
    const trimmed = name.trim();
    if (!trimmed) throw new Error(t('native.machines.needs_name'));
    if (!this.list.some((m) => m.id === id)) throw new Error(t('native.machines.no_such'));
    await this.save(this.list.map((m) => (m.id === id ? { ...m, name: trimmed } : m)));
  }

  async remove(id: string): Promise<void> {
    await this.save(this.list.filter((m) => m.id !== id && m.via !== id));
  }

  syncFromHost(hostId: string, listed: HostListed[]): Promise<boolean> {
    const run = this.syncing.then(() => this.sync(hostId, listed));
    this.syncing = run.catch(() => undefined);
    return run;
  }

  private async sync(hostId: string, listed: HostListed[]): Promise<boolean> {
    if (!this.list.some((m) => m.id === hostId)) return false;
    const others = new Set(this.list.filter((m) => m.via !== hostId).map(at));
    const wanted = new Map<string, HostListed>();
    for (const entry of listed) if (!others.has(at(entry)) && !wanted.has(at(entry))) wanted.set(at(entry), entry);
    let changed = false;
    const next: Machine[] = [];
    for (const machine of this.list) {
      if (machine.via !== hostId) {
        next.push(machine);
        continue;
      }
      const entry = wanted.get(at(machine));
      if (!entry) {
        changed = true;
        continue;
      }
      wanted.delete(at(machine));
      const name = entry.name.trim() || entry.host;
      if (name !== machine.name) changed = true;
      next.push({ ...machine, name });
    }
    for (const entry of wanted.values()) {
      changed = true;
      next.push({ id: this.newId(), name: entry.name.trim() || entry.host, host: entry.host, port: entry.port, via: hostId });
    }
    if (changed) await this.save(next);
    return changed;
  }

  private async save(next: Machine[]): Promise<void> {
    await this.storage.setItem(STORAGE_KEY, JSON.stringify(next));
    this.list = next;
    for (const listener of [...this.listeners]) listener();
  }
}
