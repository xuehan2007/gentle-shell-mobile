import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';

import type { Fleet, FleetSnapshot } from '../machines/fleet';
import type { TunnelStore } from '../machines/tunnel';

const FleetContext = createContext<Fleet | null>(null);
const TunnelContext = createContext<TunnelStore | null>(null);

export function FleetProvider({ fleet, tunnel, children }: { fleet: Fleet; tunnel?: TunnelStore; children: ReactNode }) {
  return (
    <FleetContext.Provider value={fleet}>
      <TunnelContext.Provider value={tunnel ?? null}>{children}</TunnelContext.Provider>
    </FleetContext.Provider>
  );
}

/** The tunnel link of this phone, when the shell set one up. */
export function useTunnel(): TunnelStore | null {
  return useContext(TunnelContext);
}

export function useFleet(): Fleet {
  const fleet = useContext(FleetContext);
  if (!fleet) throw new Error('useFleet outside FleetProvider');
  return fleet;
}

export function useFleetSnapshot(): FleetSnapshot {
  const fleet = useFleet();
  return useSyncExternalStore(fleet.subscribe, fleet.snapshot, fleet.snapshot);
}
