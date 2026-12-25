import { useState } from 'react';

import { formatAddress, type Address } from '../machines/address';
import { useT } from '../i18n';
import { useFleet, useTunnel } from '../state/FleetContext';
import { ScanMachineScreen } from './ScanMachineScreen';

export function tailnetAddress(address: Address): string {
  return `tailscale://${formatAddress(address)}`;
}

export function AddMachineScanner({ onClose }: { onClose(): void }) {
  const fleet = useFleet();
  const tunnel = useTunnel();
  const t = useT();
  const [error, setError] = useState<string | null>(null);
  const found = async (address: Address) => {
    setError(null);
    try {
      await fleet.store.add({ name: '', address: tailnetAddress(address) });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return;
    }
    onClose();
  };
  return (
    <ScanMachineScreen
      error={error}
      onTunnel={tunnel ? async (link) => {
        try { await tunnel.set(link); } catch { setError(t('native.machines.save_failed')); return; }
        onClose();
      } : undefined}
      onFound={(address) => void found(address)}
      onPair={(link, deviceName, events) =>
        fleet.pair(link, deviceName, {
          ...events,
          onPaired: (machine) => {
            events.onPaired(machine);
            onClose();
          },
        })
      }
      onClose={onClose}
    />
  );
}
