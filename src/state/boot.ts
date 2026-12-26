import { Fleet } from '../machines/fleet';
import { MachineStore, scopedStorage, type KeyValueStorage } from '../machines/store';
import { setPhoneNotifications } from '../notifications';
import { expoNotifier, type Notifier } from '../notifications/notifier';
import { PhoneNotifications } from '../notifications/service';
import { DEMO_MACHINES } from '../relay/demo';
import { isDemoTransport } from '../relay/index';
import { parseTunnel, withTunnel } from '../relay/switching';
import type { RelayTransport } from '../relay/transport';
import { loadTunnel, type TunnelStore } from '../machines/tunnel';
import { TabStore } from './tabs';

export interface Ready {
  fleet: Fleet;
  tunnel: TunnelStore;
  /** The open session tabs, as last left. */
  tabs: TabStore;
  /** True on the demo relay (no native module in this build). */
  demo: boolean;
  /** The phone's local notifications (off until turned on in Settings › Notifications). */
  notifications: PhoneNotifications;
}

/** Load the machine list and the open tabs, and start the fleet. */
export async function boot({ transport, storage, notifier }: { transport: RelayTransport; storage: KeyValueStorage; notifier?: Notifier }): Promise<Ready> {
  const demo = isDemoTransport(transport);
  const scoped = demo ? scopedStorage(storage, 'demo') : storage;
  const store = await MachineStore.load(scoped);
  if (demo && store.fresh) for (const machine of DEMO_MACHINES) await store.add(machine);
  const tabs = await TabStore.load(scoped);
  // Tabs of machines removed since stay closed.
  tabs.prune(store.machines.map((m) => m.id));
  const tunnel = await loadTunnel(scoped);
  const routed = demo
    ? transport
    : withTunnel(transport, {
        tunnel: () => parseTunnel(tunnel.get()),
        lanHosts: (host, port) =>
          store.machines.find((m) => m.host === host && m.port === port)?.lan ?? [],
      });
  const fleet = new Fleet({ store, transport: routed });
  fleet.start();
  const notifications = new PhoneNotifications({ fleet, tabs, storage: scoped, notifier: notifier ?? expoNotifier() });
  setPhoneNotifications(notifications);
  void notifications.start();
  return { fleet, tunnel, tabs, demo, notifications };
}
