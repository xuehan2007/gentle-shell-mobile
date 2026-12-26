import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { Fleet } from '../../machines/fleet';
import { MachineStore, MemoryStorage } from '../../machines/store';
import { FakeHost, FakeTransport } from '../../relay/fakeTransport';
import { FleetProvider } from '../../state/FleetContext';
import { pump } from '../../testing/relayHarness';
import { NewSessionScreen } from '../NewSessionScreen';

const FOLDERS = { '/home/me': [{ name: 'shop', dir: true, repo: true }], '/home/me/shop': [] };

let stop: (() => void) | null = null;
afterEach(async () => {
  await act(async () => stop?.());
  stop = null;
});

async function form(cwd?: string) {
  const transport = new FakeTransport({ schedule: (fn) => queueMicrotask(fn) });
  for (const host of ['box', 'lap']) transport.addHost(host, 47471, new FakeHost({ folders: FOLDERS }));
  const store = await MachineStore.load(new MemoryStorage());
  const box = await store.add({ name: 'Workstation', address: 'box' });
  await store.add({ name: 'Laptop', address: 'lap' });
  const fleet = new Fleet({ store, transport });
  fleet.start();
  stop = () => fleet.stop();
  await pump();
  await render(
    <FleetProvider fleet={fleet}>
      <NewSessionScreen machineId={box.id} cwd={cwd} onOpened={() => undefined} />
    </FleetProvider>,
  );
  await pump();
  return { browsed: () => transport.sent('browse').map((m) => m.path) };
}

describe('the New session form', () => {
  it('starts in the folder given on its machine, and at ~ on another one picked', async () => {
    const env = await form('/home/me/shop');
    expect(env.browsed()).toEqual(['/home/me/shop']);
    expect(screen.getByLabelText('Open a session in shop')).toBeTruthy();
    await fireEvent.press(screen.getByRole('radio', { name: 'Laptop' }));
    await pump();
    expect(env.browsed()).toEqual(['/home/me/shop', '~']);
    expect(screen.getByLabelText('Open a session in me')).toBeTruthy();
  });

  it('starts at ~ with no folder given', async () => {
    const env = await form();
    expect(env.browsed()).toEqual(['~']);
  });

  it('has its icon and title on one line over one short line of text', async () => {
    await form();
    const head = StyleSheet.flatten(screen.getByTestId('new-session-title').props.style);
    expect(head).toMatchObject({ flexDirection: 'row', alignItems: 'center' });
    expect(screen.getByTestId('new-session-title')).toContainElement(screen.getByRole('header', { name: 'New session' }));
    expect(screen.getByText('An agent in the folder you pick. It keeps running when you leave.')).toBeTruthy();
    expect(screen.queryByText(/^v\d/)).toBeNull();
  });
});
