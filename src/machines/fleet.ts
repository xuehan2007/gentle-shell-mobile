import { NO_CAPABILITIES, type Capabilities } from '../relay/capabilities';
import { RelayClient, type ConnectionState } from '../relay/client';
import type { Clock } from '../relay/clock';
import type { SessionEntry } from '../relay/protocol';
import { describePairingFailure, pairingFailureKind, type PairingFailureKind } from '../relay/pairing';
import type { RelayConnection, RelayTransport } from '../relay/transport';
import { planImport, type Unreachable } from './importHost';
import type { Machine, MachineStore } from './store';

export interface PairingEvents {
  onCode(code: string): void;
  onPaired(machine: Machine): void;
  /** It ended without pairing; `reason` is the bridge's, never shown as it is. */
  onFailed(kind: PairingFailureKind, reason: string): void;
}

export interface PairingAttempt {
  cancel(): void;
}

const dialKey = (m: Machine) => `${m.host}:${m.port}:${m.fingerprint ?? ''}`;

export interface MachineView {
  machine: Machine;
  state: ConnectionState;
  sessions: SessionEntry[];
  /** The current connection brought a session list; until then `sessions` is empty or an earlier connection's. */
  listed?: boolean;
  reason: string | null;
  capabilities: Capabilities;
  via: string | null;
  unreachable: Unreachable[];
}

export interface FleetSnapshot {
  machines: MachineView[];
}

export interface FleetOptions {
  store: MachineStore;
  transport: RelayTransport;
  clock?: Clock;
  requestTimeoutMs?: number;
}

export class Fleet {
  private readonly clients = new Map<string, { client: RelayClient; stop: () => void; key: string }>();
  private readonly listeners = new Set<() => void>();
  private readonly unreachable = new Map<string, Unreachable[]>();
  private readonly listed = new WeakSet<RelayClient>();
  private current: FleetSnapshot = { machines: [] };
  private stopStore: (() => void) | null = null;

  constructor(private readonly options: FleetOptions) {
    this.current = this.build();
  }

  start(): void {
    if (this.stopStore) return;
    this.stopStore = this.options.store.subscribe(() => this.sync());
    this.sync();
  }

  stop(): void {
    this.stopStore?.();
    this.stopStore = null;
    for (const [id, entry] of this.clients) {
      entry.stop();
      entry.client.close();
      this.clients.delete(id);
    }
    this.changed();
  }

  get store(): MachineStore {
    return this.options.store;
  }

  snapshot = (): FleetSnapshot => this.current;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  client(machineId: string): RelayClient | undefined {
    return this.clients.get(machineId)?.client;
  }

  pair(link: string, deviceName: string, events: PairingEvents): PairingAttempt {
    let done = false;
    let connection: RelayConnection | null = null;
    const finish = () => {
      done = true;
      connection?.close();
    };
    const started = this.options.transport.pair(link, deviceName, {
      onPairingCode: (code) => {
        if (!done) events.onCode(code);
      },
      onConnected: () => {
        if (done) return;
        finish();
        this.options.store.addPaired({ name: '', ...started.host }).then(
          (machine) => events.onPaired(machine),
          (error: unknown) => events.onFailed('failed', error instanceof Error ? error.message : String(error)),
        );
      },
      onMessage: () => undefined,
      onClosed: (reason) => {
        if (done) return;
        done = true;
        events.onFailed(pairingFailureKind(reason), reason);
      },
    });
    connection = started.connection;
    if (done) connection.close();
    return { cancel: finish };
  }

  async refresh(): Promise<void> {
    await Promise.allSettled(
      [...this.clients.values()].map(({ client }) => {
        if (client.state === 'connected') return client.list();
        client.reconnectNow();
        return Promise.resolve();
      }),
    );
  }

  private sync(): void {
    const machines = this.options.store.machines;
    const keys = new Map(machines.map((m) => [m.id, dialKey(m)]));
    for (const [id, entry] of this.clients) {
      // Kept while it still dials the same place (a paired machine paired again moves).
      if (keys.get(id) === entry.key) continue;
      entry.stop();
      entry.client.close();
      this.clients.delete(id);
    }
    for (const machine of machines) {
      if (this.clients.has(machine.id)) continue;
      const client = new RelayClient({
        transport: this.options.transport,
        host: machine.host,
        port: machine.port,
        fingerprint: machine.kind === 'paired' ? machine.fingerprint : undefined,
        clock: this.options.clock,
        requestTimeoutMs: this.options.requestTimeoutMs,
      });
      const stopState = client.onState((state) => {
        this.listed.delete(client);
        if (state === 'connected') {
          this.learnLan(machine.id, client.hello);
          client.list().catch(() => undefined);
          if (client.capabilities.host) client.machines().catch(() => undefined);
        }
        this.changed();
      });
      const stopMessages = client.subscribe((message) => {
        if (message.type === 'sessions') {
          this.listed.add(client);
          this.changed();
        }
        if (message.type === 'machines') this.hostList(machine.id, message.host === true, message.machines);
      });
      this.clients.set(machine.id, {
        client,
        key: dialKey(machine),
        stop: () => {
          stopState();
          stopMessages();
        },
      });
      client.start();
    }
    this.changed();
  }

  /** Remember the LAN addresses a machine reports in its hello, so the next dial tries them first. */
  private learnLan(machineId: string, hello: Record<string, unknown> | null): void {
    const lan = hello?.lan;
    if (!Array.isArray(lan)) return;
    const ips = lan.filter((ip): ip is string => typeof ip === 'string');
    if (ips.length) this.options.store.setLan(machineId, ips).catch(() => undefined);
  }

  private hostList(hostId: string, isHost: boolean, machines: unknown): void {
    if (!isHost) {
      this.unreachable.delete(hostId);
      this.changed();
      return;
    }
    const plan = planImport(Array.isArray(machines) ? machines : []);
    this.unreachable.set(hostId, plan.unreachable);
    this.changed();
    this.options.store.syncFromHost(hostId, plan.reachable).catch(() => undefined);
  }

  private build(): FleetSnapshot {
    const names = new Map(this.options.store.machines.map((m) => [m.id, m.name]));
    for (const id of [...this.unreachable.keys()]) if (!names.has(id)) this.unreachable.delete(id);
    return {
      machines: this.options.store.machines.map((machine) => {
        const client = this.clients.get(machine.id)?.client;
        const state = client?.state ?? 'connecting';
        return {
          machine,
          state,
          sessions: client?.sessions ?? [],
          listed: !!client && this.listed.has(client),
          reason: state === 'connected' ? null : reasonFor(machine, client?.closeReason ?? null),
          capabilities: client?.capabilities ?? NO_CAPABILITIES,
          via: machine.via ? (names.get(machine.via) ?? null) : null,
          unreachable: this.unreachable.get(machine.id) ?? [],
        };
      }),
    };
  }

  private changed(): void {
    this.current = this.build();
    for (const listener of [...this.listeners]) listener();
  }
}

function reasonFor(machine: Machine, reason: string | null): string | null {
  if (reason === null || machine.kind !== 'paired') return reason;
  const kind = pairingFailureKind(reason);
  return kind === 'failed' ? reason.replace(/^failed: /, '') : describePairingFailure(kind, machine.name);
}
