import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { Fleet } from '../../machines/fleet';
import { MachineStore, MemoryStorage } from '../../machines/store';
import { FakeHost, FakeTransport } from '../../relay/fakeTransport';
import { LayoutStore } from '../../state/layout';
import { tabKey, TabStore } from '../../state/tabs';
import { pump } from '../../testing/relayHarness';
import { TOOLS_HELLO, sampleTools } from '../../testing/toolsHost';
import { fakeBack } from '../testBack';
import { mountShell } from '../testShell';
import { restoreWindow, setWindow } from '../testWindow';

jest.mock('react-native-webview', () => jest.requireActual('../../testing/webviewMock'));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));

let back: ReturnType<typeof fakeBack>;
let stop: (() => void) | null = null;
beforeEach(() => {
  back = fakeBack();
});
afterEach(async () => {
  await act(async () => stop?.());
  stop = null;
  back.restore();
  await restoreWindow();
});

const FOLDERS = { '/home/me': [], '/home/me/blog': [], '/home/me/docs': [] };

async function shell({ width = 1200, tabs: layoutTabs = 'vertical' as 'vertical' | 'horizontal', compact = false } = {}) {
  await setWindow(width);
  const transport = new FakeTransport({ schedule: (fn) => queueMicrotask(fn) });
  const sessions = [
    { id: 'b', title: 'Write a post', cwd: '/home/me/blog', state: 'idle' as const },
    { id: 'd', title: '', cwd: '/home/me/docs', state: 'idle' as const },
    { id: 's1', title: 'Front', cwd: '/home/me/shop', state: 'idle' as const },
    { id: 's2', title: 'Back', cwd: '/srv/shop', state: 'idle' as const },
    { id: 'x', title: '', state: 'idle' as const },
  ];
  transport.addHost('box', 47471, new FakeHost({ hello: { ...TOOLS_HELLO, host: false }, sessions, folders: FOLDERS, tools: sampleTools() }));
  transport.addHost('lap', 47471, new FakeHost({ hello: { ...TOOLS_HELLO, host: false }, folders: FOLDERS, tools: sampleTools() }));
  const store = await MachineStore.load(new MemoryStorage());
  const box = await store.add({ name: 'Workstation', address: 'box' });
  const lap = await store.add({ name: 'Laptop', address: 'lap' });
  const fleet = new Fleet({ store, transport });
  fleet.start();
  stop = () => fleet.stop();
  await pump();
  const tabs = await TabStore.load(new MemoryStorage());
  tabs.open({ machineId: box.id, sessionId: 'd', title: '', cwd: '/home/me/docs' });
  tabs.open({ machineId: box.id, sessionId: 'b', title: 'Write a post', cwd: '/home/me/blog' });
  const layout = await LayoutStore.load(new MemoryStorage());
  layout.setTabs(layoutTabs);
  if (compact) layout.setCompact(true);
  const { screens } = await mountShell(fleet, tabs, layout);
  await pump();
  return { box: box.id, lap: lap.id, tabs, screens, browsed: () => transport.sent('browse').map((m) => m.path) };
}

const press = async (target: Parameters<typeof fireEvent.press>[0]) => {
  await fireEvent.press(target);
  await pump();
};
const formIn = (folder: string) => {
  expect(screen.getByRole('radio', { name: 'Workstation', checked: true })).toBeTruthy();
  expect(screen.getByLabelText(`Open a session in ${folder}`)).toBeTruthy();
};
const machineTool = async (machine: string, tool: string) => {
  if (!screen.queryByLabelText(`${tool} on ${machine}`)) await press(screen.getByLabelText(new RegExp(`^${machine}, Connected`)));
  await press(screen.getByLabelText(`${tool} on ${machine}`));
};

describe('the title bar’s floating terminal', () => {
  it('opens in the shown folder, not on another folder’s minimised shell', async () => {
    const env = await shell();
    const button = () => within(screen.getByTestId('title-bar')).getByRole('button', { name: 'Floating terminal' });
    await act(async () => env.tabs.activate(tabKey(env.box, 'd')));
    await press(button());
    expect(within(screen.getByTestId('floating-terminal')).getByText('Terminal in docs')).toBeTruthy();
    await press(button());
    await act(async () => env.tabs.activate(tabKey(env.box, 'b')));
    await press(button());
    expect(within(screen.getByTestId('floating-terminal')).getByText('Terminal in blog')).toBeTruthy();
  });
});

describe('a new agent beside a shown session', () => {
  it('from the docked sidebar’s Agent starts in the shown folder', async () => {
    await shell();
    await press(within(screen.getByTestId('docked-left')).getByRole('button', { name: 'Agent' }));
    formIn('blog');
  });

  it.each([412, 1200])('from the tab strip’s + at %d starts in the shown folder; pressed again it keeps what was typed', async (width) => {
    await shell({ width, tabs: 'horizontal' });
    const plus = () => within(screen.getByTestId('tab-strip')).getByLabelText('New tab');
    await press(plus());
    formIn('blog');
    await fireEvent.changeText(screen.getByLabelText('First message'), 'Half a thought');
    await press(plus());
    expect(screen.getByLabelText('First message').props.value).toBe('Half a thought');
    formIn('blog');
  });

  it('from the layout menu’s New agent tab starts in the shown folder', async () => {
    await shell();
    await press(within(screen.getByTestId('title-bar')).getByLabelText('Layout'));
    await press(screen.getByLabelText(/^New agent tab/));
    formIn('blog');
  });

  it('from a machine’s own + starts at ~', async () => {
    const env = await shell();
    const before = env.browsed().length;
    await press(screen.getByTestId('machine-plus-Workstation'));
    await press(within(screen.getByLabelText('Workstation sheet')).getByRole('menuitem', { name: 'Agent' }));
    expect(env.browsed().slice(before)).toEqual(['~']);
  });
});

describe('a machine’s Terminal', () => {
  it('passes the shown folder to the list only on the shown machine', async () => {
    const env = await shell();
    await machineTool('Workstation', 'Terminal');
    await machineTool('Laptop', 'Terminal');
    expect(env.screens).toEqual([
      { name: 'Terminals', machineId: env.box, cwd: '/home/me/blog' },
      { name: 'Terminals', machineId: env.lap },
    ]);
  });
});

describe('sidebar labels', () => {
  const card = () => screen.getByTestId('docked-left');

  it('gives the folder the room: the machine shortens first', async () => {
    await shell();
    const row = within(card()).getAllByTestId('workspace-row')[0];
    const name = StyleSheet.flatten(within(row).getByText('blog').props.style);
    const machine = StyleSheet.flatten(within(row).getByText('Workstation').props.style);
    expect(name.flex).toBeUndefined();
    expect(name).toMatchObject({ flexGrow: 1, flexShrink: 1 });
    expect(machine.flexShrink).toBeGreaterThanOrEqual(1000);
    const loose = within(card()).getByLabelText('Untitled session');
    const title = StyleSheet.flatten(within(loose).getByText('Untitled session').props.style);
    expect(title.flex).toBeUndefined();
    expect(title).toMatchObject({ flexGrow: 1, flexShrink: 1 });
    expect(StyleSheet.flatten(within(loose).getByText('Workstation').props.style).flexShrink).toBeGreaterThanOrEqual(1000);
  });

  it('tells two folders of one name apart in the sidebar and the chip', async () => {
    const env = await shell();
    const names = within(card()).getAllByTestId('workspace-row').map((r) => r.props.accessibilityLabel);
    expect(names).toEqual(['blog', 'docs', 'me/shop', 'srv/shop']);
    await act(async () => env.tabs.open({ machineId: env.box, sessionId: 's2', title: 'Back', cwd: '/srv/shop' }));
    await pump();
    expect(within(screen.getByTestId('workspace-chip')).getByText('srv/shop')).toBeTruthy();
  });

  it('tells them apart in the compact rail', async () => {
    await shell({ compact: true });
    const rail = within(screen.getByTestId('compact-sidebar'));
    expect(rail.getByRole('button', { name: 'me/shop' })).toBeTruthy();
    expect(rail.getByRole('button', { name: 'srv/shop' })).toBeTruthy();
  });

  it('names a session without a title by its folder, in the sidebar, the rail and its tab', async () => {
    const env = await shell();
    const row = within(card()).getByTestId(`sidebar-tab-${env.box}/d`);
    expect(row.props.accessibilityLabel).toBe('docs');
    expect(within(card()).getAllByLabelText('Untitled session')).toHaveLength(1);
    await press(screen.getByLabelText('Compact workspace sidebar'));
    expect(screen.getByTestId(`compact-tab-${env.box}/d`).props.accessibilityLabel).toBe('docs');
    await setWindow(412);
    expect(screen.getByTestId(`session-tab-${env.box}/d`).props.accessibilityLabel).toBe('docs');
  });
});
