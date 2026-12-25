import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { Linking } from 'react-native';

import { MemoryStorage } from '../../machines/store';
import { loadTunnel } from '../../machines/tunnel';
import { FleetProvider } from '../../state/FleetContext';
import { SettingsPageScreen } from '../../screens/SettingsScreen';
import { marksFleet, mountShell } from '../../shell/testShell';
import { FakeHost } from '../../relay/fakeTransport';
import { pump } from '../../testing/relayHarness';
import { AddMachineScanner } from '../AddMachineScanner';
import { DeepLinkAdd } from '../DeepLinkAdd';

type Scanned = { type: string; data: string };
const mockCamera: { props: { onBarcodeScanned?: (scan: Scanned) => void } | null } = { props: null };

jest.mock('expo-camera', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const answer = { granted: true, status: 'granted', canAskAgain: true, expires: 'never' };
  return {
    CameraView: (props: Record<string, unknown>) => {
      mockCamera.props = props;
      return React.createElement(View, { testID: 'camera' });
    },
    useCameraPermissions: () => {
      const [permission, setPermission] = React.useState(null);
      const request = async () => {
        setPermission(answer);
        return answer;
      };
      return [permission, request, request];
    },
  };
});
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));

let stop: (() => void) | null = null;
afterEach(async () => {
  await act(async () => stop?.());
  stop = null;
  jest.restoreAllMocks();
});

async function scan(data: string) {
  const handler = mockCamera.props?.onBarcodeScanned;
  if (!handler) throw new Error('the camera is not scanning');
  await act(async () => handler({ type: 'qr', data }));
}

describe('opening the scanner', () => {
  it('keeps the secret out of the confirmation and saves only after consent', async () => {
    const env = await marksFleet();
    stop = env.stop;
    const tunnel = await loadTunnel(new MemoryStorage());
    const close = jest.fn();
    const link = 'https://example.org/' + 'a'.repeat(64) + '/';
    await render(<FleetProvider fleet={env.fleet} tunnel={tunnel}><AddMachineScanner onClose={close} /></FleetProvider>);
    await scan(link);
    expect(screen.getByText('example.org')).toBeTruthy();
    expect(screen.queryByText(/a{64}/)).toBeNull();
    expect(tunnel.get()).toBe('');
    await fireEvent.press(screen.getByText('Save'));
    expect(tunnel.get()).toBe(link);
    expect(close).toHaveBeenCalledTimes(1);
  });
  it('Remote access has "Scan a QR code" next to Add, and it opens the scanner', async () => {
    const env = await marksFleet();
    stop = env.stop;
    const opened: unknown[] = [];
    await render(
      <FleetProvider fleet={env.fleet}>
        <SettingsPageScreen page="remote-access" demo={false} onOpen={(route) => opened.push(route)} />
      </FleetProvider>,
    );
    await pump();
    expect(screen.getByLabelText('Add')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Scan a QR code'));
    expect(opened).toEqual([{ name: 'ScanMachine' }]);
  });

  it('the drawer’s "Add a machine" offers the scanner and the address field', async () => {
    const env = await marksFleet();
    stop = env.stop;
    const { screens } = await mountShell(env.fleet);
    await fireEvent.press(screen.getByTestId('workspace-chip'));
    await fireEvent.press(within(screen.getByLabelText('Sidebar')).getByLabelText('Add a machine'));
    const sheet = screen.getByLabelText('Add a machine sheet');
    await fireEvent.press(within(sheet).getByLabelText('Scan a QR code'));
    expect(screens).toEqual([{ name: 'ScanMachine' }]);
    await fireEvent.press(screen.getByTestId('workspace-chip'));
    await fireEvent.press(within(screen.getByLabelText('Sidebar')).getByLabelText('Add a machine'));
    await fireEvent.press(within(screen.getByLabelText('Add a machine sheet')).getByLabelText('Enter an address'));
    expect(screens[1]).toEqual({ name: 'SettingsPage', page: 'remote-access' });
  });

  it('the palette has "Scan a QR code" with "Add a machine"', async () => {
    const env = await marksFleet();
    stop = env.stop;
    const { screens } = await mountShell(env.fleet);
    await fireEvent.press(screen.getByLabelText('Search'));
    await fireEvent.changeText(screen.getByLabelText('Search commands, workspaces, files…'), 'scan a qr');
    await fireEvent.press(screen.getByLabelText('Scan a QR code'));
    await pump();
    expect(screens).toEqual([{ name: 'ScanMachine' }]);
  });
});

describe('AddMachineScanner', () => {
  it('adds a found address through the fleet’s store and closes', async () => {
    const env = await marksFleet();
    stop = env.stop;
    const onClose = jest.fn();
    await render(
      <FleetProvider fleet={env.fleet}>
        <AddMachineScanner onClose={onClose} />
      </FleetProvider>,
    );
    await act(async () => undefined);
    await scan('tailscale://laptop.tail1.ts.net');
    await fireEvent.press(screen.getByRole('button', { name: 'Add' }));
    await pump();
    expect(env.fleet.store.machines.map((m) => [m.name, m.host, m.port])).toContainEqual(['laptop.tail1.ts.net', 'laptop.tail1.ts.net', 47471]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('pairs from a scanned pairing link: shows the code, adds the machine once confirmed, and closes', async () => {
    const env = await marksFleet();
    stop = env.stop;
    const fp = `SHA256:${'A'.repeat(43)}`;
    const studio = env.transport.addHost('192.168.1.9', 47470, new FakeHost());
    const pairing = studio.enablePairing(fp, 'SeCrEtCoDe123', '654 321');
    const onClose = jest.fn();
    await render(
      <FleetProvider fleet={env.fleet}>
        <AddMachineScanner onClose={onClose} />
      </FleetProvider>,
    );
    await act(async () => undefined);
    await scan(`gentle-shell://pair?v=1&host=192.168.1.9&port=47470&code=SeCrEtCoDe123&fp=${fp}`);
    await fireEvent.press(screen.getByRole('button', { name: 'Pair' }));
    await pump();
    expect(screen.getByText('Confirm this code on 192.168.1.9: 654 321')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => pairing.confirm());
    await pump();
    const added = env.fleet.store.machines.find((m) => m.host === '192.168.1.9');
    expect(added).toMatchObject({ port: 47470, kind: 'paired', fingerprint: fp });
    expect([...pairing.devices.values()]).toEqual(['iPhone']);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows why an address already taken can’t be added, and keeps the scanner open', async () => {
    const env = await marksFleet();
    stop = env.stop;
    const onClose = jest.fn();
    await render(
      <FleetProvider fleet={env.fleet}>
        <AddMachineScanner onClose={onClose} />
      </FleetProvider>,
    );
    await act(async () => undefined);
    const before = env.fleet.store.machines.length;
    await scan('tailscale://box');
    await fireEvent.press(screen.getByRole('button', { name: 'Add' }));
    await pump();
    expect(screen.getByRole('alert')).toHaveTextContent('Workstation already uses box:47471');
    expect(env.fleet.store.machines.length).toBe(before);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('camera')).toBeTruthy();
  });
});

describe('DeepLinkAdd', () => {
  const link = `gentlemobile://add?address=${encodeURIComponent('tailscale://studio.tail1.ts.net')}`;

  async function mount(initial: string | null) {
    const env = await marksFleet();
    stop = env.stop;
    let listener: ((event: { url: string }) => void) | null = null;
    jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(initial);
    jest.spyOn(Linking, 'addEventListener').mockImplementation(((_: string, fn: (event: { url: string }) => void) => {
      listener = fn;
      return { remove: () => (listener = null) };
    }) as unknown as typeof Linking.addEventListener);
    await render(
      <FleetProvider fleet={env.fleet}>
        <DeepLinkAdd />
      </FleetProvider>,
    );
    await pump();
    return { env, open: async (url: string) => act(async () => listener?.({ url })) };
  }

  it('asks first, showing the host, and adds only after the person confirms', async () => {
    const { env } = await mount(link);
    const before = env.fleet.store.machines.length;
    expect(screen.getByText('Add studio.tail1.ts.net?')).toBeTruthy();
    expect(screen.getByText(/tailscale:\/\/studio\.tail1\.ts\.net:47471/)).toBeTruthy();
    expect(env.fleet.store.machines.length).toBe(before);
    await fireEvent.press(screen.getByLabelText('Add'));
    await pump();
    expect(env.fleet.store.machines.map((m) => m.host)).toContain('studio.tail1.ts.net');
    expect(screen.queryByText('Add studio.tail1.ts.net?')).toBeNull();
  });

  it('a link while running asks too; Cancel adds nothing', async () => {
    const { env, open } = await mount(null);
    const before = env.fleet.store.machines.length;
    expect(screen.queryByText(/^Add .*\?$/)).toBeNull();
    await open(link);
    expect(screen.getByText('Add studio.tail1.ts.net?')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Cancel'));
    await pump();
    expect(env.fleet.store.machines.length).toBe(before);
    expect(screen.queryByText('Add studio.tail1.ts.net?')).toBeNull();
  });

  it('the link opened on the iOS simulator, a bare Tailscale IP, asks while running and adds on confirm', async () => {
    const { env, open } = await mount(null);
    await open('gentlemobile://add?address=100.64.0.1:47471');
    expect(screen.getByText('Add 100.64.0.1?')).toBeTruthy();
    expect(screen.getByText(/tailscale:\/\/100\.64\.0\.1:47471/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Add'));
    await pump();
    expect(env.fleet.store.machines.map((m) => [m.host, m.port])).toContainEqual(['100.64.0.1', 47471]);
  });

  it('a taken address shows the store’s message and adds nothing', async () => {
    const { env, open } = await mount(null);
    const before = env.fleet.store.machines.length;
    await open(`gentlemobile://add?address=${encodeURIComponent('tailscale://box')}`);
    await fireEvent.press(screen.getByLabelText('Add'));
    await pump();
    expect(screen.getByRole('alert')).toHaveTextContent('Workstation already uses box:47471');
    expect(env.fleet.store.machines.length).toBe(before);
  });

  it('a malformed link does nothing', async () => {
    const { env, open } = await mount('gentlemobile://add?address=javascript%3Aalert(1)');
    const before = env.fleet.store.machines.length;
    await open('gentlemobile://add?nope=1');
    await open('gentlemobile://add?address=%E0%A4%A');
    await open(`gentlemobile://add?address=${encodeURIComponent('gentle-shell://pair?v=1&host=a&port=1&code=x&fp=y')}`);
    expect(screen.queryByText(/^Add .*\?$/)).toBeNull();
    expect(env.fleet.store.machines.length).toBe(before);
  });
});
