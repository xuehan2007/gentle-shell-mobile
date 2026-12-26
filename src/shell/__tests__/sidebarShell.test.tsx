import { act, fireEvent, render, screen, within, waitFor } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { BrowserStore } from '../../browser/store';
import { t, type TextKey } from '../../i18n';
import { Fleet } from '../../machines/fleet';
import { MachineStore, MemoryStorage, type KeyValueStorage } from '../../machines/store';
import { FakeHost, FakeTransport } from '../../relay/fakeTransport';
import type { SessionEntry } from '../../relay/protocol';
import { FleetProvider } from '../../state/FleetContext';
import { LAYOUT_KEY, LayoutStore } from '../../state/layout';
import { keyOf, tabKey, TabStore } from '../../state/tabs';
import { TabsProvider } from '../../state/TabsContext';
import { WorkspaceStore } from '../../state/workspaces';
import { colors } from '../../theme';
import { pump } from '../../testing/relayHarness';
import { TOOLS_HELLO, sampleTools, toolsFleet } from '../../testing/toolsHost';
import { swipeDecision } from '../Drawer';
import { FilesSidebar } from '../FilesSidebar';
import { Shell } from '../Shell';
import { fakeBack } from '../testBack';
import { marksFleet, mountShell } from '../testShell';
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


describe('left drawer', () => {
  it('opens from the workspace chip, lists folders with their sessions and opens one', async () => {
    const env = await marksFleet();
    stop = env.stop;
    await mountShell(env.fleet);
    expect(screen.queryByLabelText('Sidebar')).toBeNull();
    await fireEvent.press(screen.getByTestId('workspace-chip'));
    const sidebar = screen.getByLabelText('Sidebar');
    expect(within(sidebar).getByText('WORKSPACES')).toBeTruthy();
    expect(within(sidebar).getAllByTestId('workspace-row').map((r) => r.props.accessibilityLabel)).toEqual(['shop', 'api', 'docs']);
    expect(within(sidebar).getByText('MACHINES')).toBeTruthy();
    await fireEvent.press(within(sidebar).getByLabelText('Asks a question'));
    await pump();
    // The drawer closes on the session, now a tab and shown.
    expect(screen.queryByLabelText('Sidebar')).toBeNull();
    expect(screen.getByTestId(`session-tab-${env.machineId}/n1`).props.accessibilityState).toMatchObject({ selected: true });
  });

  it('closes on its scrim and opens by an edge swipe', async () => {
    const env = await marksFleet();
    stop = env.stop;
    await mountShell(env.fleet);
    await fireEvent.press(screen.getByTestId('workspace-chip'));
    await fireEvent.press(screen.getByTestId('drawer-scrim-left'));
    expect(screen.queryByLabelText('Sidebar')).toBeNull();
    expect(screen.getByTestId('drawer-edge-left')).toBeTruthy();
    expect(swipeDecision('left', false, 60, 4)).toBe('open');
    expect(swipeDecision('left', false, -60, 4)).toBeNull();
    expect(swipeDecision('left', true, -60, 4)).toBe('close');
    expect(swipeDecision('right', false, -60, 4)).toBe('open');
    expect(swipeDecision('right', true, 60, 4)).toBe('close');
    // A vertical scroll is never a swipe.
    expect(swipeDecision('left', false, 60, 90)).toBeNull();
  });

  it('filters by its search field, as the desktop’s sidebar search does', async () => {
    const env = await marksFleet();
    stop = env.stop;
    await mountShell(env.fleet);
    await fireEvent.press(screen.getByTestId('workspace-chip'));
    const sidebar = screen.getByLabelText('Sidebar');
    await fireEvent.changeText(within(sidebar).getByLabelText('Search tabs'), 'broke');
    expect(within(sidebar).getAllByTestId('workspace-row').map((r) => r.props.accessibilityLabel)).toEqual(['api']);
    expect(within(sidebar).getByLabelText('Broke the build')).toBeTruthy();
    expect(within(sidebar).queryByLabelText('Busy one')).toBeNull();
    await fireEvent.changeText(within(sidebar).getByLabelText('Search tabs'), 'zzz');
    expect(within(sidebar).getByText('No matching workspaces or sessions')).toBeTruthy();
    expect(within(sidebar).queryAllByTestId('workspace-row')).toEqual([]);
  });

  it('lists each machine with its state and session count, its host’s machines and the unreachable ones', async () => {
    const env = await toolsFleet();
    stop = env.stop;
    await mountShell(env.fleet);
    await pump();
    await fireEvent.press(screen.getByTestId('workspace-chip'));
    const sidebar = screen.getByLabelText('Sidebar');
    const rows = within(sidebar).getAllByTestId('machine-row');
    expect(rows.map((r) => r.props.accessibilityLabel)).toEqual(['Workstation, Connected, 2 sessions', 'Laptop, Unreachable, 0 sessions', 'Build box, Unreachable, 0 sessions']);
    await fireEvent.press(within(sidebar).getByLabelText('Laptop, Unreachable, 0 sessions'));
    expect(within(sidebar).getByText('via Workstation')).toBeTruthy();
    await fireEvent.press(within(sidebar).getByLabelText('Workstation, Connected, 2 sessions'));
    expect(within(sidebar).getByText('Not reachable from this phone')).toBeTruthy();
    expect(within(sidebar).getByLabelText('VPS: Reached over SSH; this phone connects over the tailnet only.')).toBeTruthy();
  });

  it('opens a machine’s tools as its server offers them', async () => {
    const env = await toolsFleet();
    stop = env.stop;
    const { screens } = await mountShell(env.fleet);
    await fireEvent.press(screen.getByTestId('workspace-chip'));
    await fireEvent.press(screen.getByLabelText('Workstation, Connected, 2 sessions'));
    for (const tool of ['Terminal', 'Files', 'Git', 'Bots', 'Memory']) {
      await fireEvent.press(screen.getByLabelText(`${tool} on Workstation`));
      if (tool !== 'Memory') {
        await fireEvent.press(screen.getByTestId('workspace-chip'));
        if (!screen.queryByLabelText(`Terminal on Workstation`)) await fireEvent.press(screen.getByLabelText('Workstation, Connected, 2 sessions'));
      }
    }
    expect(screens).toEqual([
      { name: 'Terminals', machineId: env.machineId },
      { name: 'Files', machineId: env.machineId },
      { name: 'Git', machineId: env.machineId },
      { name: 'Bots', machineId: env.machineId },
      { name: 'Memory', machineId: env.machineId },
    ]);
  });

  it('hides the tools its server doesn’t offer', async () => {
    const env = await toolsFleet({ terminalSessions: false, engram: false, botDefinitions: false });
    stop = env.stop;
    await mountShell(env.fleet);
    await fireEvent.press(screen.getByTestId('workspace-chip'));
    await fireEvent.press(screen.getByLabelText('Workstation, Connected, 2 sessions'));
    expect(screen.queryByLabelText('Terminal on Workstation')).toBeNull();
    expect(screen.queryByLabelText('Memory on Workstation')).toBeNull();
    expect(screen.queryByLabelText('Bots on Workstation')).toBeNull();
    expect(screen.getByLabelText('Files on Workstation')).toBeTruthy();
    expect(screen.getByLabelText('Git on Workstation')).toBeTruthy();
  });

  it('lists each machine’s bots', async () => {
    const env = await toolsFleet();
    stop = env.stop;
    const { screens } = await mountShell(env.fleet);
    await fireEvent.press(screen.getByTestId('workspace-chip'));
    expect(await screen.findByText('BOTS · WORKSTATION')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Changelog keeper'));
    expect(screens).toEqual([{ name: 'Bot', machineId: env.machineId, botId: 'a1b2c3d4e5f60718' }]);
  });
});

describe('right drawer', () => {
  it('shows Files, Changes and Branches for the shown session’s folder', async () => {
    const env = await toolsFleet();
    stop = env.stop;
    const store = await TabStore.load(new MemoryStorage());
    store.open({ machineId: env.machineId, sessionId: 'ws-1', title: 'Fix the form', cwd: '/home/me/shop' });
    const { screens } = await mountShell(env.fleet, store);
    await pump();
    await fireEvent.press(screen.getByLabelText('Show Files sidebar'));
    const side = await screen.findByLabelText('Files sidebar');
    expect(within(side).getByText('shop')).toBeTruthy();
    expect(env.sent('fs_list').map((m) => m.path)).toContain('/home/me/shop');
    expect(within(side).getAllByTestId('tree-entry').map((e) => e.props.accessibilityLabel)).toEqual([
      'notes, folder',
      'src, folder',
      'big.log, file',
      'logo.png, file',
      'package.json, file',
      'README.md, file',
    ]);
    // The search field filters the tree.
    await fireEvent.changeText(within(side).getByLabelText('Search files'), 'read');
    expect(within(side).getAllByTestId('tree-entry').map((e) => e.props.accessibilityLabel)).toEqual(['README.md, file']);
    await fireEvent.press(within(side).getByLabelText('README.md, file'));
    expect(screens).toEqual([{ name: 'File', machineId: env.machineId, path: '/home/me/shop/README.md' }]);
  });

  it('counts the changes, lists them and the branches, with the branch in the footer', async () => {
    const env = await toolsFleet();
    stop = env.stop;
    const store = await TabStore.load(new MemoryStorage());
    store.open({ machineId: env.machineId, sessionId: 'ws-1', title: 'Fix the form', cwd: '/home/me/shop' });
    await mountShell(env.fleet, store);
    await pump();
    await fireEvent.press(screen.getByLabelText('Show Files sidebar'));
    const side = await screen.findByLabelText('Files sidebar');
    expect(within(side).getByTestId('files-branch').props.accessibilityLabel).toBe('Branches: main');
    expect(within(side).getByTestId('files-changed').props.accessibilityLabel).toBe('Changes: ±3');
    // Git from the rail, the drawer's one switcher; Git keeps its Changes / Branches.
    await fireEvent.press(within(side).getByRole('tab', { name: 'Git' }));
    expect(await within(side).findByRole('tab', { name: 'Changes, 3', selected: true })).toBeTruthy();
    expect(within(side).getAllByTestId('change-row').map((r) => r.props.accessibilityLabel)).toEqual([
      'src/b file.ts, renamed, staged',
      'README.md, modified',
      'notes/ñandú.txt, untracked',
    ]);
    await fireEvent.press(within(side).getByRole('tab', { name: 'Branches' }));
    await waitFor(() => expect(within(side).getAllByTestId('branch-row').map((r) => r.props.accessibilityLabel)).toEqual(['main, current', 'feature/checkout']));
  });

  it('has the desktop’s activity rail, in its order, switching the drawer or opening the screens', async () => {
    const env = await toolsFleet();
    stop = env.stop;
    const store = await TabStore.load(new MemoryStorage());
    store.open({ machineId: env.machineId, sessionId: 'ws-1', title: 'Fix the form', cwd: '/home/me/shop' });
    const { screens } = await mountShell(env.fleet, store);
    await pump();
    await fireEvent.press(screen.getByLabelText('Show Files sidebar'));
    const rail = await screen.findByLabelText('Activity rail');
    expect(within(rail).getAllByRole('tab').map((t) => t.props.accessibilityLabel)).toEqual(['Files', 'Git', 'Git History', 'Engram', 'Agents', 'Usage & Stats', 'Sessions', 'Profiles', 'Providers', 'Configuration']);
    expect(within(rail).getByRole('tab', { name: 'Files', selected: true })).toBeTruthy();
    await fireEvent.press(within(rail).getByRole('tab', { name: 'Agents' }));
    expect(await screen.findByText('2 active · 1 done · $0.3520')).toBeTruthy();
    await fireEvent.press(within(screen.getByLabelText('Activity rail')).getByRole('tab', { name: 'Git' }));
    expect(await within(screen.getByLabelText('Files sidebar')).findByRole('tab', { name: 'Changes, 3', selected: true })).toBeTruthy();
    await fireEvent.press(within(screen.getByLabelText('Activity rail')).getByRole('tab', { name: 'Sessions' }));
    expect(await screen.findByLabelText('Sessions screen')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    // Configuration, Profiles and Providers are the desktop's overlays, not pushed screens.
    for (const [tool, title] of [
      ['Configuration', 'Settings'],
      ['Profiles', 'Profiles'],
      ['Providers', 'Providers'],
    ]) {
      await fireEvent.press(screen.getByLabelText('Show Files sidebar'));
      await fireEvent.press(within(screen.getByLabelText('Activity rail')).getByRole('tab', { name: tool }));
      expect(await screen.findByLabelText(`${title} screen`)).toBeTruthy();
      await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
      expect(screen.queryByLabelText(`${title} screen`)).toBeNull();
    }
    expect(screens).toEqual([]);
  });

  it('docks Memory (Engram) in the drawer beside Files, Git and Agents, as the desktop docks it (presentation.rs `docked`)', async () => {
    const env = await toolsFleet();
    stop = env.stop;
    const store = await TabStore.load(new MemoryStorage());
    store.open({ machineId: env.machineId, sessionId: 'ws-1', title: 'Fix the form', cwd: '/home/me/shop' });
    const { screens } = await mountShell(env.fleet, store);
    await pump();
    await fireEvent.press(screen.getByLabelText('Show Files sidebar'));
    await pump();
    await fireEvent.press(within(screen.getByLabelText('Activity rail')).getByRole('tab', { name: 'Engram' }));
    const side = await screen.findByLabelText('Files sidebar');
    expect(within(side).getByRole('tab', { name: 'Engram', selected: true })).toBeTruthy();
    expect(within(side).getByLabelText('Memory')).toBeTruthy();
    expect(within(side).getByLabelText('Search memories')).toBeTruthy();
    // It reads the shown session's folder's project.
    expect(env.sent('engram')[0]).toMatchObject({ read: { kind: 'project', cwd: '/home/me/shop' } });
    expect(screens).toEqual([]);
    // Back to Files from the rail.
    await fireEvent.press(within(side).getByRole('tab', { name: 'Files' }));
    await pump();
    expect(within(screen.getByLabelText('Files sidebar')).queryByLabelText('Memory')).toBeNull();
  });

  it('opens Memory, Files, Git changes and a branch from the palette in the drawer, not as screens', async () => {
    const env = await toolsFleet();
    stop = env.stop;
    const store = await TabStore.load(new MemoryStorage());
    store.open({ machineId: env.machineId, sessionId: 'ws-1', title: 'Fix the form', cwd: '/home/me/shop' });
    const { screens } = await mountShell(env.fleet, store);
    await pump();
    const run = async (query: string, row: string) => {
      await fireEvent.press(screen.getByLabelText('Search'));
      await pump();
      await fireEvent.changeText(screen.getByLabelText('Search commands, workspaces, files…'), query);
      const found = within(screen.getByLabelText('Palette'))
        .getAllByTestId('palette-row')
        .find((r) => r.props.accessibilityLabel === row);
      await fireEvent.press(found!);
      await pump();
      expect(screen.queryByLabelText('Palette')).toBeNull();
      return screen.getByLabelText('Files sidebar');
    };
    let side = await run('memory', 'Memory');
    expect(within(side).getByRole('tab', { name: 'Engram', selected: true })).toBeTruthy();
    side = await run('files', 'Files');
    // The rail's Files lit, the drawer's one switcher.
    expect(within(side).getAllByRole('tab', { name: 'Files', selected: true })).toHaveLength(1);
    side = await run('git changes', 'Git changes');
    expect(within(side).getByRole('tab', { name: 'Changes, 3', selected: true })).toBeTruthy();
    side = await run('feature', 'feature/checkout');
    expect(within(side).getByRole('tab', { name: 'Branches', selected: true })).toBeTruthy();
    expect(screens).toEqual([]);
  });

  it('has no Terminal, Git or Memory icons in the folder’s header: the rail is the one switcher (files/tree.rs 2347-2420)', async () => {
    const env = await toolsFleet();
    stop = env.stop;
    const store = await TabStore.load(new MemoryStorage());
    store.open({ machineId: env.machineId, sessionId: 'ws-1', title: 'Fix the form', cwd: '/home/me/shop' });
    const { screens } = await mountShell(env.fleet, store);
    await pump();
    await fireEvent.press(screen.getByLabelText('Show Files sidebar'));
    await pump();
    for (const tool of ['Terminal here', 'Git here', 'Memory here']) expect(within(screen.getByLabelText('Files sidebar')).queryByLabelText(tool)).toBeNull();
    expect(screens).toEqual([]);
  });

  it('falls back to Files, lit in the rail, when the shown tab moves to a machine without Engram', async () => {
    // Workstation offers Engram; Laptop doesn't.
    const transport = new FakeTransport({ schedule: (fn) => queueMicrotask(fn) });
    const folders = { '/home/me/shop': [{ name: 'src', dir: true, repo: false }], '/home/me/blog': [{ name: 'posts', dir: true, repo: false }] };
    transport.addHost('box', 47471, new FakeHost({ hello: { ...TOOLS_HELLO }, sessions: [{ id: 'ws-1', title: 'Fix the form', cwd: '/home/me/shop', state: 'idle', since: 1 }], folders, tools: sampleTools() }));
    transport.addHost('lap', 47471, new FakeHost({ hello: { ...TOOLS_HELLO, engram: false }, sessions: [{ id: 'lp-1', title: 'Write a post', cwd: '/home/me/blog', state: 'idle', since: 1 }], folders, tools: sampleTools() }));
    const machines = await MachineStore.load(new MemoryStorage());
    const ws = await machines.add({ name: 'Workstation', address: 'box' });
    const lap = await machines.add({ name: 'Laptop', address: 'lap' });
    const fleet = new Fleet({ store: machines, transport });
    fleet.start();
    stop = () => fleet.stop();
    await pump();
    const store = await TabStore.load(new MemoryStorage());
    store.open({ machineId: lap.id, sessionId: 'lp-1', title: 'Write a post', cwd: '/home/me/blog' });
    store.open({ machineId: ws.id, sessionId: 'ws-1', title: 'Fix the form', cwd: '/home/me/shop' });
    await mountShell(fleet, store);
    await pump();
    await fireEvent.press(screen.getByLabelText('Show Files sidebar'));
    await pump();
    await fireEvent.press(within(screen.getByLabelText('Activity rail')).getByRole('tab', { name: 'Engram' }));
    expect(await within(screen.getByLabelText('Files sidebar')).findByLabelText('Memory')).toBeTruthy();
    // The Laptop's tab comes forward.
    await act(async () => store.activate(`${lap.id}/lp-1`));
    const side = await screen.findByLabelText('Files sidebar');
    const rail = within(side).getByLabelText('Activity rail');
    expect(within(rail).queryByRole('tab', { name: 'Engram' })).toBeNull();
    expect(within(rail).getByRole('tab', { name: 'Files', selected: true })).toBeTruthy();
    // The Files sidebar of the Laptop's folder, on its Files tab.
    expect(within(side).getByText('blog')).toBeTruthy();
    expect(within(side).getAllByRole('tab', { name: 'Files', selected: true })).toHaveLength(1);
    expect(within(side).queryByLabelText('Memory')).toBeNull();
    // Back on Workstation, the drawer stays on Files: the fallback is a choice, not a mask.
    await act(async () => store.activate(`${ws.id}/ws-1`));
    expect(await within(screen.getByLabelText('Activity rail')).findByRole('tab', { name: 'Files', selected: true })).toBeTruthy();
  });
});

const style = (testID: string) => StyleSheet.flatten(screen.getByTestId(testID).props.style);
const widthOf = (testID: string) => style(testID).width;
const saved = async (storage: MemoryStorage) => JSON.parse((await storage.getItem(LAYOUT_KEY)) ?? 'null');

/**
 * Workstation with its two sessions in `shop`, and an open tab in `blog` (a folder of its own: a
 * second workspace); the `shop` tab shown.
 */
async function shellAt(width: number, storage = new MemoryStorage()) {
  await setWindow(width);
  const env = await toolsFleet();
  stop = env.stop;
  const tabs = await TabStore.load(new MemoryStorage());
  tabs.open({ machineId: env.machineId, sessionId: 'ws-1', title: 'Fix the form', cwd: '/home/me/shop' });
  tabs.open({ machineId: env.machineId, sessionId: 'b1', title: 'Blog post', cwd: '/home/me/blog' });
  const shop = tabKey(env.machineId, 'ws-1');
  const blog = tabKey(env.machineId, 'b1');
  tabs.activate(shop);
  const layout = await LayoutStore.load(storage);
  const { screens } = await mountShell(env.fleet, tabs, layout, new BrowserStore(new MemoryStorage()));
  await pump();
  return { env, tabs, layout, storage, screens, shop, blog };
}

const menu = () => screen.getByTestId('workspace-menu');
const item = (name: string | RegExp) => within(menu()).getByRole('menuitem', { name });
const openMenu = async () => {
  await fireEvent.press(screen.getByTestId('workspace-chip'));
  return menu();
};

describe('the title bar’s workspace chip on a wide window', () => {
  it('opens the workspace menu under the chip instead of hiding the sidebar; Back and the scrim close it', async () => {
    await shellAt(1200);
    await openMenu();
    expect(screen.getByTestId('docked-left')).toBeTruthy();
    expect(screen.getByTestId('workspace-chip').props.accessibilityState).toMatchObject({ expanded: true });
    // Under the chip: below the thin title bar, from the left.
    expect(style('workspace-menu-place')).toMatchObject({ position: 'absolute', top: 36 + 4, left: 8 });
    await act(async () => expect(back.press()).toBe(true));
    expect(screen.queryByTestId('workspace-menu')).toBeNull();
    expect(screen.getByTestId('docked-left')).toBeTruthy();
    await openMenu();
    await fireEvent.press(screen.getByTestId('workspace-menu-scrim'));
    expect(screen.queryByTestId('workspace-menu')).toBeNull();
    expect(screen.getByTestId('workspace-chip').props.accessibilityState).toMatchObject({ expanded: false });
  });

  it('lists the desktop’s entries in its order after the new sessions: workspaces (the current one checked), search, Bots, Machines, tab placement, Compact sidebar', async () => {
    await shellAt(1200);
    await openMenu();
    const labels = within(menu())
      .getAllByRole('menuitem')
      .map((b) => b.props.accessibilityLabel as string);
    expect(labels).toEqual([
      'New session on Workstation…',
      'shop',
      'blog',
      'Search workspaces…',
      'Bots',
      'Workstation',
      'Fix the form',
      'Write the 1.4 changelog · Working',
      'Bots · Workstation',
      // The machines Workstation lists that this phone has not reached: no sessions, no new one.
      'Laptop',
      'Build box',
      'Horizontal tabs',
      'Vertical tabs',
      'Compact sidebar',
    ]);
    expect(within(menu()).getByText('Machines')).toBeTruthy();
    expect(item('shop').props.accessibilityState).toMatchObject({ checked: true });
    expect(item('blog').props.accessibilityState).toMatchObject({ checked: false });
    expect(item('Fix the form').props.accessibilityState).toMatchObject({ checked: true });
    expect(item('Vertical tabs').props.accessibilityState).toMatchObject({ checked: true });
    expect(item('Horizontal tabs').props.accessibilityState).toMatchObject({ checked: false });
    expect(item('Compact sidebar').props.accessibilityState).toMatchObject({ checked: false });
    // No keyboard hints on a phone.
    expect(within(menu()).queryByText(/Ctrl|⌘|Alt/)).toBeNull();
  });

  it('switches workspace from it', async () => {
    const { tabs, blog } = await shellAt(1200);
    await openMenu();
    await fireEvent.press(item('blog'));
    expect(tabs.snapshot().active).toBe(blog);
    expect(screen.queryByTestId('workspace-menu')).toBeNull();
    await openMenu();
    expect(item('blog').props.accessibilityState).toMatchObject({ checked: true });
  });

  it('opens the palette on its Workspaces category from “Search workspaces…”', async () => {
    await shellAt(1200);
    await openMenu();
    await fireEvent.press(item('Search workspaces…'));
    expect(screen.queryByTestId('workspace-menu')).toBeNull();
    const palette = screen.getByLabelText('Palette');
    expect(within(palette).getByRole('tab', { name: 'Workspaces', selected: true })).toBeTruthy();
  });

  it('opens the bots, a machine, its sessions and a new session on it', async () => {
    const { env, tabs, screens } = await shellAt(1200);
    await openMenu();
    await fireEvent.press(item('Bots'));
    expect(screens).toEqual([{ name: 'Bots', machineId: env.machineId }]);
    await openMenu();
    await fireEvent.press(item('Bots · Workstation'));
    expect(screens).toEqual([
      { name: 'Bots', machineId: env.machineId },
      { name: 'Bots', machineId: env.machineId },
    ]);

    await openMenu();
    await fireEvent.press(item('Write the 1.4 changelog · Working'));
    expect(tabs.snapshot().active).toBe(tabKey(env.machineId, '00000000000000aa'));
    expect(tabs.snapshot().tabs.map(keyOf)).toContain(tabKey(env.machineId, '00000000000000aa'));

    await openMenu();
    await fireEvent.press(item('Workstation'));
    expect(screen.queryByTestId('workspace-menu')).toBeNull();
    expect(within(screen.getByTestId('docked-left')).getByLabelText('Workstation, Connected, 2 sessions').props.accessibilityState).toMatchObject({ expanded: true });

    await openMenu();
    await fireEvent.press(item('New session on Workstation…'));
    expect(tabs.snapshot().active).toBeNull();
    expect(screen.queryByTestId('workspace-menu')).toBeNull();
  });
});

describe('the left sidebar’s compact toggle', () => {
  it('sits inside the sidebar’s card, left of “Search tabs”; the rail’s toggle at its top shows it again', async () => {
    const { storage } = await shellAt(1200);
    const row = within(screen.getByTestId('docked-left')).getByTestId('sidebar-search-row');
    const [toggle] = within(row).getAllByRole('button');
    expect(toggle.props.accessibilityLabel).toBe('Compact workspace sidebar');
    expect(within(row).getByLabelText('Search tabs')).toBeTruthy();
    await fireEvent.press(toggle);
    expect(screen.queryByLabelText('Search tabs')).toBeNull();
    expect(widthOf('docked-left')).toBe(42);
    expect(await saved(storage)).toMatchObject({ left: false });
    const rail = screen.getByTestId('compact-sidebar');
    expect(within(rail).getAllByRole('button')[0].props.accessibilityLabel).toBe('Expand workspace sidebar');
    await fireEvent.press(within(rail).getByLabelText('Expand workspace sidebar'));
    expect(widthOf('docked-left')).toBe(260);
    expect(screen.getByLabelText('Search tabs')).toBeTruthy();
    expect(await saved(storage)).toMatchObject({ left: true });
  });
});

describe('vertical and horizontal tabs', () => {
  it('lists the tabs in the sidebar by default; horizontal tabs put a strip atop the conversation and no tab rows in the sidebar, and are remembered', async () => {
    const { storage, shop, blog } = await shellAt(1200);
    expect(screen.queryByTestId('tab-strip')).toBeNull();
    expect(within(screen.getByTestId('docked-left')).getByTestId(`sidebar-tab-${shop}`)).toBeTruthy();
    await openMenu();
    await fireEvent.press(item('Horizontal tabs'));
    const strip = within(screen.getByTestId('conversation-card')).getByTestId('tab-strip');
    expect(within(strip).getByTestId(`session-tab-${shop}`)).toBeTruthy();
    expect(within(strip).getByTestId(`session-tab-${blog}`)).toBeTruthy();
    const side = screen.getByTestId('docked-left');
    expect(within(side).queryByTestId(`sidebar-tab-${shop}`)).toBeNull();
    expect(within(side).queryByText('Fix the form')).toBeNull();
    // A session no tab holds still lists under its workspace.
    expect(within(side).getByText('Write the 1.4 changelog')).toBeTruthy();
    expect(await saved(storage)).toMatchObject({ tabs: 'horizontal' });
    // No compact rail with horizontal tabs: neither the menu’s entry nor the toggle.
    await openMenu();
    expect(within(menu()).queryByRole('menuitem', { name: 'Compact sidebar' })).toBeNull();
    expect(item('Horizontal tabs').props.accessibilityState).toMatchObject({ checked: true });
    await act(async () => expect(back.press()).toBe(true));
    expect(within(screen.getByTestId('docked-left')).queryByLabelText('Compact workspace sidebar')).toBeNull();
    await openMenu();
    await fireEvent.press(item('Vertical tabs'));
    expect(screen.queryByTestId('tab-strip')).toBeNull();
    expect(within(screen.getByTestId('docked-left')).getByTestId(`sidebar-tab-${shop}`)).toBeTruthy();
    expect(await saved(storage)).toMatchObject({ tabs: 'vertical' });
  });

  it('opens with horizontal tabs when they were left so', async () => {
    const storage = new MemoryStorage();
    await storage.setItem(LAYOUT_KEY, JSON.stringify({ version: 1, left: true, right: true, rightWidth: 260, tabs: 'horizontal' }));
    await shellAt(1200, storage);
    expect(within(screen.getByTestId('conversation-card')).getByTestId('tab-strip')).toBeTruthy();
  });
});

describe('the compact sidebar (sidebars/compact.rs)', () => {
  it('is the narrow icon column: the toggle, each workspace’s coloured initials tile with its tabs and the “+”, the new-workspace folder at the bottom', async () => {
    const { shop, blog } = await shellAt(1200);
    await openMenu();
    await fireEvent.press(item('Compact sidebar'));
    const rail = screen.getByTestId('compact-sidebar');
    expect(widthOf('docked-left')).toBe(42);
    const buttons = within(rail)
      .getAllByRole(/button|tab/)
      .map((b) => b.props.accessibilityLabel as string);
    expect(buttons).toEqual(['Expand workspace sidebar', 'shop', 'Fix the form', 'New agent or terminal', 'blog', 'Blog post', 'New workspace']);
    const shopTile = within(rail).getByRole('button', { name: 'shop' });
    expect(shopTile.props.accessibilityState).toMatchObject({ selected: true });
    expect(within(rail).getByRole('button', { name: 'blog' }).props.accessibilityState).toMatchObject({ selected: false });
    expect(within(shopTile).getByText('Sh')).toBeTruthy();
    expect(within(within(rail).getByRole('button', { name: 'blog' })).getByText('Bl')).toBeTruthy();
    // 28 × 28, rounded, the current one outlined.
    const tileStyle = StyleSheet.flatten(within(rail).getByTestId('compact-workspace-0').props.style);
    expect(tileStyle).toMatchObject({ width: 28, height: 28, borderRadius: 6, borderWidth: 1 });
    expect(tileStyle.borderColor).not.toBe('transparent');
    expect(StyleSheet.flatten(within(rail).getByTestId('compact-workspace-1').props.style).borderColor).toBe('transparent');
    // A tab: its kind icon and its number, the shown one raised.
    const tab = within(rail).getByTestId(`compact-tab-${shop}`);
    expect(within(tab).getByText('1')).toBeTruthy();
    expect(tab.props.accessibilityState).toMatchObject({ selected: true });
    expect(StyleSheet.flatten(tab.props.style)).toMatchObject({ backgroundColor: colors.raised });
    expect(within(rail).getByTestId(`compact-tab-${blog}`).props.accessibilityState).toMatchObject({ selected: false });
  });

  it('switches workspace from a tile, opens a tab, starts a session in the current workspace from its “+” menu and opens the workspaces from the folder', async () => {
    const { env, tabs, layout, blog, shop } = await shellAt(1200);
    await act(async () => layout.setLeft(false));
    const rail = () => screen.getByTestId('compact-sidebar');
    await fireEvent.press(within(rail()).getByRole('button', { name: 'blog' }));
    expect(tabs.snapshot().active).toBe(blog);
    expect(within(rail()).getByRole('button', { name: 'blog' }).props.accessibilityState).toMatchObject({ selected: true });
    await fireEvent.press(within(rail()).getByTestId(`compact-tab-${shop}`));
    expect(tabs.snapshot().active).toBe(shop);
    // The "+" opens the desktop's workspace menu, not a session at once.
    await fireEvent.press(within(rail()).getByLabelText('New agent or terminal'));
    await pump();
    expect(env.sent('open')).toEqual([]);
    const sheet = screen.getByLabelText('shop sheet');
    expect(within(sheet).getAllByRole('menuitem').map((i) => i.props.accessibilityLabel)).toEqual(['New agent', 'New terminal', 'Continue last session']);
    await fireEvent.press(within(sheet).getByRole('menuitem', { name: 'New agent' }));
    await pump();
    expect(env.sent('open').map((m) => m.cwd)).toEqual(['/home/me/shop']);
    expect(screen.queryByLabelText('shop sheet')).toBeNull();
    await fireEvent.press(within(rail()).getByLabelText('New workspace'));
    expect(within(screen.getByLabelText('Palette')).getByRole('tab', { name: 'Workspaces', selected: true })).toBeTruthy();
  });

  it('its “+” menu opens a terminal in the workspace’s folder and continues its last session, saying so when none is left', async () => {
    const { env, tabs, layout, screens } = await shellAt(1200);
    await act(async () => layout.setLeft(false));
    const rail = () => screen.getByTestId('compact-sidebar');
    const choose = async (name: string) => {
      await fireEvent.press(within(rail()).getByLabelText('New agent or terminal'));
      await fireEvent.press(within(screen.getByLabelText('shop sheet')).getByRole('menuitem', { name }));
      await pump();
    };
    await choose('New terminal');
    expect(screens).toEqual([{ name: 'Terminal', machineId: env.machineId, cwd: '/home/me/shop' }]);
    await choose('Continue last session');
    expect(tabs.snapshot().active).toBe(tabKey(env.machineId, '00000000000000aa'));
    await choose('Continue last session');
    expect(tabs.snapshot().tabs).toHaveLength(3);
    expect(screen.getByText('No past session to continue: none exists for this folder, or all are already open.')).toBeTruthy();
    expect(env.sent('open')).toEqual([]);
  });

  it('opens compact when it was left so, and has no resize handle', async () => {
    const storage = new MemoryStorage();
    await storage.setItem(LAYOUT_KEY, JSON.stringify({ version: 1, left: false, right: true, rightWidth: 260 }));
    await shellAt(1200, storage);
    expect(screen.getByTestId('compact-sidebar')).toBeTruthy();
    expect(widthOf('docked-left')).toBe(42);
    expect(screen.queryByLabelText('Resize sidebar')).toBeNull();
    expect(screen.getByLabelText('Resize Files sidebar')).toBeTruthy();
  });
});

/** Workstation, connected, listing `sessions`; the shell over it with `remembered` folders and `tabs`. */
async function shellWith({ sessions = [], remembered = [], tabs: open = [] }: { sessions?: SessionEntry[]; remembered?: string[]; tabs?: { sessionId: string; title: string; cwd: string }[] }) {
  const transport = new FakeTransport({ schedule: (fn) => queueMicrotask(fn) });
  transport.addHost('box', 47471, new FakeHost({ hello: TOOLS_HELLO, sessions: sessions.map((s) => ({ ...s })) }));
  const machines = await MachineStore.load(new MemoryStorage());
  const machine = await machines.add({ name: 'Workstation', address: 'box' });
  const fleet = new Fleet({ store: machines, transport });
  fleet.start();
  await pump();
  stop = () => fleet.stop();
  const storage = new MemoryStorage();
  const workspaces = await WorkspaceStore.load(storage);
  if (remembered.length) workspaces.remember(machine.id, remembered);
  const tabs = await TabStore.load(new MemoryStorage());
  for (const t of open) tabs.open({ machineId: machine.id, ...t });
  const sent = (type: string) => transport.sent(type);
  await render(
    <FleetProvider fleet={fleet}>
      <TabsProvider store={tabs}>
        <Shell onScreen={() => undefined} layout={await LayoutStore.load(new MemoryStorage())} browser={new BrowserStore(new MemoryStorage())} workspaces={workspaces} />
      </TabsProvider>
    </FleetProvider>,
  );
  await pump();
  return { machineId: machine.id, tabs, workspaces, storage, sent };
}

const homeWorkspaces = () => within(screen.getByTestId('home')).queryAllByTestId('home-workspace').map((w) => w.props.accessibilityLabel as string);

describe('workspaces with no live session', () => {
  it('lists the remembered folders on the home with no session and no tab, instead of "No sessions yet"', async () => {
    await shellWith({ remembered: ['/home/x/webapp', '/'] });
    expect(homeWorkspaces()).toEqual(['webapp', '/']);
    expect(within(screen.getByTestId('home')).queryAllByTestId('home-session')).toEqual([]);
    expect(screen.queryByText('No sessions yet')).toBeNull();
  });

  it('remembers the folders of the listed sessions', async () => {
    const env = await shellWith({ sessions: [{ id: 'a1', title: 'Api work', cwd: '/srv/api', state: 'idle' }] });
    expect(env.workspaces.snapshot()[env.machineId]).toEqual(['/srv/api']);
    expect(homeWorkspaces()).toEqual(['api']);
  });

  it('keeps the folder when its last tab closes, saved for the next launch', async () => {
    const env = await shellWith({ tabs: [{ sessionId: 'gone', title: 'Happy', cwd: '/home/x/webapp' }] });
    expect(screen.queryByTestId('home')).toBeNull();
    await act(async () => env.tabs.close(tabKey(env.machineId, 'gone')));
    await pump();
    expect(homeWorkspaces()).toEqual(['webapp']);
    await pump();
    const reloaded = await WorkspaceStore.load(env.storage);
    expect(reloaded.snapshot()[env.machineId]).toEqual(['/home/x/webapp']);
  });

  it('lists them in the sidebar with no rows, and forgetting one takes it off', async () => {
    const env = await shellWith({ remembered: ['/home/x/webapp', '/'] });
    await fireEvent.press(screen.getByTestId('workspace-chip'));
    expect(await screen.findByRole('button', { name: 'webapp' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '/' })).toBeTruthy();
    await act(async () => env.workspaces.forget(env.machineId, '/'));
    await pump();
    expect(screen.queryByRole('button', { name: '/' })).toBeNull();
    expect(screen.getByRole('button', { name: 'webapp' })).toBeTruthy();
  });

  it('lists them in the workspace menu on a wide window; picking one without sessions opens the new-session form, starting nothing', async () => {
    await setWindow(1600);
    const env = await shellWith({
      sessions: [{ id: 'ws-1', title: 'Fix the form', cwd: '/home/me/shop', state: 'idle' }],
      remembered: ['/home/x/webapp', '/'],
      tabs: [{ sessionId: 'ws-1', title: 'Fix the form', cwd: '/home/me/shop' }],
    });
    await fireEvent.press(screen.getByTestId('workspace-chip'));
    const menu = screen.getByTestId('workspace-menu');
    const names = within(menu)
      .getAllByRole('menuitem')
      .map((i) => i.props.accessibilityLabel as string);
    expect(names.slice(1, 4)).toEqual(['shop', 'webapp', '/']);
    await fireEvent.press(within(menu).getByRole('menuitem', { name: 'webapp' }));
    await pump();
    expect(env.tabs.snapshot().active).toBeNull();
    expect(screen.getByLabelText('First message')).toBeTruthy();
    expect(env.sent('open')).toEqual([]);
  });
});

// The desktop's Delete: asked first, its tabs close (a server's agent keeps running), the folder
// goes.
describe('deleting a workspace', () => {
  const DELETE = () => t('workspace.menu.delete' as TextKey);
  const confirmDelete = async () => {
    await fireEvent.press(screen.getByRole('button', { name: DELETE() }));
    await pump();
  };
  const sidebarRow = (name: string) => screen.getAllByTestId('workspace-row').find((r) => r.props.accessibilityLabel === name)!;

  it('from the workspace menu: asks, then forgets the folder everywhere and for the next launch, touching no session', async () => {
    await setWindow(1600);
    const env = await shellWith({
      sessions: [{ id: 'ws-1', title: 'Fix the form', cwd: '/home/me/shop', state: 'idle' }],
      remembered: ['/home/x/webapp', '/'],
      tabs: [{ sessionId: 'ws-1', title: 'Fix the form', cwd: '/home/me/shop' }],
    });
    await fireEvent.press(screen.getByTestId('workspace-chip'));
    // Offered for the empty ones only: shop has a live session.
    expect(screen.queryByTestId(`workspace-menu-delete:${env.machineId}:/home/me/shop`)).toBeNull();
    expect(screen.getByTestId(`workspace-menu-delete:${env.machineId}:/`)).toBeTruthy();
    await fireEvent.press(screen.getByTestId(`workspace-menu-delete:${env.machineId}:/home/x/webapp`));
    await pump();
    // The menu closed; the question names the workspace and nothing changed yet.
    expect(screen.queryByTestId('workspace-menu')).toBeNull();
    expect(screen.getByText(t('native.workspace.delete.title' as TextKey, 'webapp'))).toBeTruthy();
    expect(env.workspaces.snapshot()[env.machineId]).toContain('/home/x/webapp');
    await confirmDelete();
    expect(env.workspaces.snapshot()[env.machineId]).toEqual(['/home/me/shop', '/']);
    await fireEvent.press(screen.getByTestId('workspace-chip'));
    const names = within(screen.getByTestId('workspace-menu'))
      .getAllByRole('menuitem')
      .map((i) => i.props.accessibilityLabel as string);
    expect(names.slice(1, 3)).toEqual(['shop', '/']);
    expect(names).not.toContain('webapp');
    expect(env.tabs.snapshot().tabs).toHaveLength(1);
    expect(env.sent('close')).toEqual([]);
    await pump();
    expect((await WorkspaceStore.load(env.storage)).snapshot()[env.machineId]).toEqual(['/home/me/shop', '/']);
  });

  it('Cancel keeps it', async () => {
    await setWindow(1600);
    const env = await shellWith({ remembered: ['/home/x/webapp'] });
    await fireEvent.press(screen.getByTestId('workspace-chip'));
    await fireEvent.press(screen.getByTestId(`workspace-menu-delete:${env.machineId}:/home/x/webapp`));
    await pump();
    await fireEvent.press(screen.getByRole('button', { name: t('session.dialogs.cancel') }));
    await pump();
    expect(screen.queryByText(t('native.workspace.delete.title' as TextKey, 'webapp'))).toBeNull();
    expect(env.workspaces.snapshot()[env.machineId]).toEqual(['/home/x/webapp']);
  });

  it('from the sidebar row’s long press: its open tabs whose sessions are gone close, and it does not come back', async () => {
    const env = await shellWith({ remembered: ['/home/x/webapp', '/'], tabs: [{ sessionId: 'gone', title: 'Happy', cwd: '/home/x/webapp' }] });
    await fireEvent.press(screen.getByTestId('workspace-chip'));
    await pump();
    await fireEvent(sidebarRow('webapp'), 'longPress');
    await waitFor(() => expect(screen.getByTestId('workspace-delete').props.accessibilityState?.disabled).toBeFalsy());
    await fireEvent.press(screen.getByTestId('workspace-delete'));
    expect(await screen.findByText(t('native.workspace.delete.tabs.one' as TextKey), { exact: false })).toBeTruthy();
    await confirmDelete();
    expect(env.tabs.snapshot().tabs).toEqual([]);
    expect(env.workspaces.snapshot()[env.machineId]).toEqual(['/']);
    await pump();
    expect(homeWorkspaces()).toEqual(['/']);
    expect(env.sent('close')).toEqual([]);
  });

  it('refuses one whose machine still lists sessions in it: Delete is disabled and nothing changes', async () => {
    const env = await shellWith({ sessions: [{ id: 'a1', title: 'Api work', cwd: '/srv/api', state: 'working' }], remembered: ['/home/x/webapp'] });
    await fireEvent.press(screen.getByTestId('workspace-chip'));
    await pump();
    await fireEvent(sidebarRow('api'), 'longPress');
    const item = await screen.findByTestId('workspace-delete');
    expect(item.props.accessibilityState).toEqual({ disabled: true });
    expect(screen.getByText(t('native.workspace.delete.live' as TextKey))).toBeTruthy();
    await fireEvent.press(item);
    await pump();
    expect(screen.queryByRole('button', { name: DELETE() })).toBeNull();
    expect(env.workspaces.snapshot()[env.machineId]).toEqual(['/srv/api', '/home/x/webapp']);
    expect(screen.getByRole('button', { name: 'api' })).toBeTruthy();
  });
});

/** Workstation listing `sessions`, on a wide window with the compact sidebar, `remembered` folders and `tabs` open. */
async function compactShell({ sessions = [], remembered = [], tabs: open = [] }: { sessions?: SessionEntry[]; remembered?: string[]; tabs?: { sessionId: string; title: string; cwd: string }[] }) {
  await setWindow(1200);
  const transport = new FakeTransport({ schedule: (fn) => queueMicrotask(fn) });
  transport.addHost('box', 47471, new FakeHost({ hello: TOOLS_HELLO, sessions: sessions.map((s) => ({ ...s })) }));
  const machines = await MachineStore.load(new MemoryStorage());
  const machine = await machines.add({ name: 'Workstation', address: 'box' });
  const fleet = new Fleet({ store: machines, transport });
  fleet.start();
  await pump();
  stop = () => fleet.stop();
  const workspaces = await WorkspaceStore.load(new MemoryStorage());
  if (remembered.length) workspaces.remember(machine.id, remembered);
  const tabs = await TabStore.load(new MemoryStorage());
  for (const tab of open) tabs.open({ machineId: machine.id, ...tab });
  const storage = new MemoryStorage();
  await storage.setItem(LAYOUT_KEY, JSON.stringify({ version: 1, left: false, right: true, rightWidth: 260 }));
  const sent = (type: string) => transport.sent(type);
  await render(
    <FleetProvider fleet={fleet}>
      <TabsProvider store={tabs}>
        <Shell onScreen={() => undefined} layout={await LayoutStore.load(storage)} browser={new BrowserStore(new MemoryStorage())} workspaces={workspaces} />
      </TabsProvider>
    </FleetProvider>,
  );
  await pump();
  return { machineId: machine.id, tabs, workspaces, sent };
}

describe('Delete from the compact sidebar', () => {
  const DELETE = () => t('workspace.menu.delete' as TextKey);
  const rail = () => screen.getByTestId('compact-sidebar');
  const tile = (name: string) => within(rail()).getByRole('button', { name });

  it('a tile’s long press offers Delete; it asks, then closes the workspace’s tabs and forgets the folder, touching no session', async () => {
    const env = await compactShell({ remembered: ['/home/x/webapp', '/'], tabs: [{ sessionId: 'gone', title: 'Happy', cwd: '/home/x/webapp' }] });
    await fireEvent(tile('webapp'), 'longPress');
    const item = await screen.findByTestId('workspace-delete');
    expect(item.props.accessibilityState?.disabled).toBeFalsy();
    expect(item.props.accessibilityLabel).toBe(DELETE());
    await fireEvent.press(item);
    await pump();
    // The question names it and its tab; nothing changed yet.
    expect(screen.getByText(t('native.workspace.delete.title' as TextKey, 'webapp'))).toBeTruthy();
    expect(screen.getByText(t('native.workspace.delete.tabs.one' as TextKey), { exact: false })).toBeTruthy();
    expect(env.workspaces.snapshot()[env.machineId]).toEqual(['/home/x/webapp', '/']);
    await fireEvent.press(screen.getByRole('button', { name: DELETE() }));
    await pump();
    expect(env.tabs.snapshot().tabs).toEqual([]);
    expect(env.workspaces.snapshot()[env.machineId]).toEqual(['/']);
    expect(within(rail()).queryByRole('button', { name: 'webapp' })).toBeNull();
    expect(tile('/')).toBeTruthy();
    expect(env.sent('close')).toEqual([]);
  });

  it('Cancel keeps it', async () => {
    const env = await compactShell({ remembered: ['/home/x/webapp'] });
    await fireEvent(tile('webapp'), 'longPress');
    await fireEvent.press(screen.getByTestId('workspace-delete'));
    await pump();
    await fireEvent.press(screen.getByRole('button', { name: t('session.dialogs.cancel') }));
    await pump();
    expect(screen.queryByText(t('native.workspace.delete.title' as TextKey, 'webapp'))).toBeNull();
    expect(env.workspaces.snapshot()[env.machineId]).toEqual(['/home/x/webapp']);
    expect(tile('webapp')).toBeTruthy();
  });

  it('refuses one whose machine still lists sessions in it: Delete is disabled, says why, and nothing changes', async () => {
    const env = await compactShell({ sessions: [{ id: 'a1', title: 'Api work', cwd: '/srv/api', state: 'working' }], remembered: ['/home/x/webapp'] });
    await fireEvent(tile('api'), 'longPress');
    const item = await screen.findByTestId('workspace-delete');
    expect(item.props.accessibilityState).toEqual({ disabled: true });
    expect(screen.getByText(t('native.workspace.delete.live' as TextKey))).toBeTruthy();
    await fireEvent.press(item);
    await pump();
    expect(screen.queryByRole('button', { name: DELETE() })).toBeNull();
    expect(env.workspaces.snapshot()[env.machineId]).toEqual(['/srv/api', '/home/x/webapp']);
    expect(tile('api')).toBeTruthy();
  });

  it('a tile’s tap still switches to its workspace, opening no menu', async () => {
    const env = await compactShell({ remembered: ['/home/x/webapp'], tabs: [{ sessionId: 'gone', title: 'Happy', cwd: '/home/x/webapp' }] });
    await act(async () => env.tabs.activate(null));
    await fireEvent.press(tile('webapp'));
    await pump();
    expect(env.tabs.snapshot().active).not.toBeNull();
    expect(screen.queryByTestId('workspace-delete')).toBeNull();
  });
});

async function phone(off: Parameters<typeof toolsFleet>[0] = {}, tabs?: TabStore) {
  const env = await toolsFleet(off);
  stop = env.stop;
  const store = tabs ?? (await TabStore.load(new MemoryStorage()));
  const { screens } = await mountShell(env.fleet, store);
  await pump();
  await fireEvent.press(screen.getByTestId('workspace-chip'));
  await pump();
  return { env, store, screens };
}

const leftDrawer = () => screen.getByLabelText('Sidebar');
const items = (sheet: string) => within(screen.getByLabelText(`${sheet} sheet`)).getAllByRole('menuitem');
const names = (sheet: string) => items(sheet).map((i) => i.props.accessibilityLabel);
const plusItem = (sheet: string, name: string) => within(screen.getByLabelText(`${sheet} sheet`)).getByRole('menuitem', { name });
const machineRow = (root: ReturnType<typeof leftDrawer>) => within(root).getAllByTestId('machine-row').find((r) => String(r.props.accessibilityLabel).startsWith('Workstation,'))!;
/** A machine row’s “+”: its own button beside the row, not inside it (an accessible row would swallow it on Android). */
const machinePlus = (root: ReturnType<typeof leftDrawer>) => within(root).getByTestId('machine-plus-Workstation');
const workspacePlus = () => within(leftDrawer()).getByTestId('workspace-plus-shop');

describe('the Workspaces header', () => {
  it('has the desktop’s folder-plus, “New workspace”, opening the workspace switcher (the palette’s Workspaces)', async () => {
    await phone();
    expect(within(leftDrawer()).queryByLabelText('New session')).toBeNull();
    await fireEvent.press(within(leftDrawer()).getByLabelText('New workspace'));
    expect(await within(screen.getByLabelText('Palette')).findByRole('tab', { name: 'Workspaces', selected: true })).toBeTruthy();
    expect(screen.queryByLabelText('Sidebar')).toBeNull();
  });
});

describe('a workspace row’s “+”', () => {
  it('is its own button beside the row, not inside it', async () => {
    await phone();
    const row = within(leftDrawer()).getByTestId('workspace-row');
    expect(workspacePlus().props.accessibilityLabel).toBe('New agent or terminal in this workspace');
    expect(within(row).queryByLabelText('New agent or terminal in this workspace')).toBeNull();
  });

  it('opens the desktop’s menu: New agent, New terminal, Continue last session, in that order', async () => {
    await phone();
    await fireEvent.press(workspacePlus());
    expect(names('shop')).toEqual(['New agent', 'New terminal', 'Continue last session']);
    // The row itself still folds and unfolds; the "+" does not.
    expect(within(leftDrawer()).getByTestId('workspace-row').props.accessibilityState).toMatchObject({ expanded: true });
  });

  it('New agent starts a session in the workspace’s folder and shows it', async () => {
    const { env, store } = await phone();
    await fireEvent.press(workspacePlus());
    await fireEvent.press(plusItem('shop', 'New agent'));
    await pump();
    expect(env.sent('open').map((m) => m.cwd)).toEqual(['/home/me/shop']);
    expect(store.snapshot().active).toBe(tabKey(env.machineId, 'fake-1'));
    expect(screen.queryByLabelText('shop sheet')).toBeNull();
  });

  it('New terminal opens a terminal in the workspace’s folder', async () => {
    const { env, screens } = await phone();
    await fireEvent.press(workspacePlus());
    await fireEvent.press(plusItem('shop', 'New terminal'));
    await pump();
    expect(screens).toEqual([{ name: 'Terminal', machineId: env.machineId, cwd: '/home/me/shop' }]);
    expect(screen.queryByLabelText('shop sheet')).toBeNull();
  });

  it('New terminal is there but off when the machine offers no terminal', async () => {
    const { screens } = await phone({ terminalSessions: false });
    await fireEvent.press(workspacePlus());
    const terminal = plusItem('shop', 'New terminal');
    expect(terminal.props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(terminal);
    expect(screens).toEqual([]);
  });

  it('Continue last session opens the newest session no tab shows, then the next; with none left it says so', async () => {
    const { env, store } = await phone();
    const go = async () => {
      if (!screen.queryByLabelText('Sidebar')) await fireEvent.press(screen.getByTestId('workspace-chip'));
      await fireEvent.press(workspacePlus());
      await fireEvent.press(plusItem('shop', 'Continue last session'));
      await pump();
    };
    await go();
    expect(store.snapshot().active).toBe(tabKey(env.machineId, '00000000000000aa'));
    await go();
    expect(store.snapshot().active).toBe(tabKey(env.machineId, 'ws-1'));
    await go();
    expect(store.snapshot().tabs).toHaveLength(2);
    expect(within(leftDrawer()).getByRole('alert', { name: 'No past session to continue: none exists for this folder, or all are already open.' })).toBeTruthy();
    expect(env.sent('open')).toEqual([]);
  });
});

describe('a machine row’s “+”', () => {
  const plus = () => machinePlus(leftDrawer());

  it('is a button of its own beside the row, named for the machine', async () => {
    await phone();
    expect(plus().props.accessibilityLabel).toBe('New session on this machine');
    expect(plus().props.accessibilityHint).toBe('Workstation');
    expect(within(machineRow(leftDrawer())).queryByLabelText('New session on this machine')).toBeNull();
  });

  it('opens the desktop’s menu: Terminal (in ~), then Agent (choose a folder), then the machine’s tools', async () => {
    await phone();
    await fireEvent.press(plus());
    expect(names('Workstation')).toEqual(['Terminal', 'Agent', 'Files', 'Git', 'Bots', 'Memory']);
    const sheet = screen.getByLabelText('Workstation sheet');
    expect(within(sheet).getByText('Terminal in ~')).toBeTruthy();
    expect(within(sheet).getByText('Choose a folder for the agent')).toBeTruthy();
    // The row stays folded: the "+" is its own button.
    expect(machineRow(leftDrawer()).props.accessibilityState).toMatchObject({ expanded: false });
  });

  it('Terminal opens a shell in the machine’s home folder', async () => {
    const { env, screens } = await phone();
    await fireEvent.press(plus());
    await fireEvent.press(plusItem('Workstation', 'Terminal'));
    await pump();
    expect(screens).toEqual([{ name: 'Terminal', machineId: env.machineId, cwd: '~' }]);
  });

  it('Files opens the machine’s files, and each other tool its screen', async () => {
    const { env, screens } = await phone();
    await fireEvent.press(plus());
    await fireEvent.press(plusItem('Workstation', 'Files'));
    await pump();
    expect(screens).toEqual([{ name: 'Files', machineId: env.machineId }]);
    expect(screen.queryByLabelText('Workstation sheet')).toBeNull();
    for (const [tool, name] of [['Git', 'Git'], ['Bots', 'Bots'], ['Memory', 'Memory']] as const) {
      if (!screen.queryByLabelText('Sidebar')) await fireEvent.press(screen.getByTestId('workspace-chip'));
      await fireEvent.press(plus());
      await fireEvent.press(plusItem('Workstation', tool));
      await pump();
      expect(screens[screens.length - 1]).toEqual({ name, machineId: env.machineId });
    }
  });

  it('lists only the tools the machine’s server offers', async () => {
    await phone({ files: false, engram: false });
    await fireEvent.press(plus());
    expect(names('Workstation')).toEqual(['Terminal', 'Agent', 'Git', 'Bots']);
  });

  it('Terminal is off, saying why, when the connection has no terminal sessions', async () => {
    const { screens } = await phone({ terminalSessions: false });
    await fireEvent.press(plus());
    const terminal = plusItem('Workstation', 'Terminal');
    expect(terminal.props.accessibilityState).toMatchObject({ disabled: true });
    expect(within(screen.getByLabelText('Workstation sheet')).getByText('Terminal sessions are not available on this connection')).toBeTruthy();
    await fireEvent.press(terminal);
    expect(screens).toEqual([]);
  });

  it('Agent opens the new session on that machine, where its folder is chosen', async () => {
    const tabs = await TabStore.load(new MemoryStorage());
    const env0 = await phone({}, tabs);
    tabs.open({ machineId: env0.env.machineId, sessionId: 'ws-1', title: 'Fix the form', cwd: '/home/me/shop' });
    await pump();
    await fireEvent.press(plus());
    await fireEvent.press(plusItem('Workstation', 'Agent'));
    await pump();
    expect(tabs.snapshot().active).toBeNull();
    expect(screen.queryByLabelText('Sidebar')).toBeNull();
    expect(env0.screens).toEqual([]);
  });
});

describe('a Bots section’s “+”', () => {
  it('is the desktop’s “New bot”, straight to that machine’s bots (no menu)', async () => {
    const { env, screens } = await phone();
    await fireEvent.press(within(leftDrawer()).getByLabelText('New bot'));
    expect(screens).toEqual([{ name: 'Bots', machineId: env.machineId }]);
  });
});

describe('docked in a wide window', () => {
  it('has the same “+” menus and header action in the sidebar’s card', async () => {
    await setWindow(1200);
    const env = await toolsFleet();
    stop = env.stop;
    const tabs = await TabStore.load(new MemoryStorage());
    tabs.open({ machineId: env.machineId, sessionId: 'ws-1', title: 'Fix the form', cwd: '/home/me/shop' });
    const { screens } = await mountShell(env.fleet, tabs);
    await pump();
    const card = () => screen.getByTestId('docked-left');
    expect(within(card()).getByLabelText('New workspace')).toBeTruthy();
    await fireEvent.press(within(card()).getByTestId('workspace-plus-shop'));
    expect(names('shop')).toEqual(['New agent', 'New terminal', 'Continue last session']);
    await fireEvent.press(plusItem('shop', 'New terminal'));
    await pump();
    expect(screens).toEqual([{ name: 'Terminal', machineId: env.machineId, cwd: '/home/me/shop' }]);
    await fireEvent.press(machinePlus(card()));
    expect(names('Workstation')).toEqual(['Terminal', 'Agent', 'Files', 'Git', 'Bots', 'Memory']);
  });
});

const RAIL = ['Files', 'Git', 'Git History', 'Engram', 'Agents', 'Usage & Stats', 'Sessions', 'Profiles', 'Providers', 'Configuration'];

async function filesDrawer() {
  const env = await toolsFleet();
  stop = env.stop;
  const store = await TabStore.load(new MemoryStorage());
  store.open({ machineId: env.machineId, sessionId: 'ws-1', title: 'Fix the form', cwd: '/home/me/shop' });
  const { screens } = await mountShell(env.fleet, store);
  await pump();
  await fireEvent.press(screen.getByLabelText('Show Files sidebar'));
  await pump();
  return { env, screens };
}

const filesSide = () => screen.getByLabelText('Files sidebar');
const header = () => within(filesSide()).getByTestId('files-header');

describe('the phone’s Files drawer', () => {
  it('has one switcher, the rail’s row: no Files tab row and no terminal, Git or Memory icons in the folder’s header', async () => {
    await filesDrawer();
    expect(within(filesSide()).getAllByRole('tab').map((t) => t.props.accessibilityLabel)).toEqual(RAIL);
    expect(within(filesSide()).getAllByRole('tab', { name: 'Files', selected: true })).toHaveLength(1);
    // The rail's row is the only tab list (role queries skip a plain View: by its label).
    expect(within(filesSide()).getByLabelText('Activity rail')).toBeTruthy();
    expect(within(filesSide()).queryByLabelText('Sidebar views')).toBeNull();
    for (const gone of ['Terminal here', 'Git here', 'Memory here']) expect(within(filesSide()).queryByLabelText(gone)).toBeNull();
  });

  it('heads the folder with its name and the desktop’s ⋯ (Refresh, Collapse All, Show Ignored Files); no New File or New Folder on another machine’s folder', async () => {
    await filesDrawer();
    expect(within(header()).getByText('shop')).toBeTruthy();
    expect(within(header()).getAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual(['More']);
    expect(within(filesSide()).queryByLabelText('New File')).toBeNull();
    expect(within(filesSide()).queryByLabelText('New Folder')).toBeNull();
    await fireEvent.press(within(header()).getByLabelText('More'));
    const sheet = screen.getByLabelText('More sheet');
    expect(within(sheet).getAllByRole('button').map((b) => b.props.accessibilityLabel).filter((l) => l !== 'Close')).toEqual(['Refresh', 'Collapse All', 'Show Ignored Files']);
  });

  it('on Git keeps only its own Changes / Branches switch and the desktop’s History, and no ⋯ (the desktop’s ⋯ is the file tree’s)', async () => {
    await filesDrawer();
    await fireEvent.press(within(screen.getByLabelText('Activity rail')).getByRole('tab', { name: 'Git' }));
    await pump();
    const git = within(filesSide()).getByLabelText('Sidebar views');
    expect(git.props.accessibilityRole).toBe('tablist');
    expect(within(git).getAllByRole('tab').map((t) => t.props.accessibilityLabel)).toEqual(['Changes, 3', 'Branches', 'History']);
    expect(within(git).getByRole('tab', { name: 'History' }).props.accessibilityState).toMatchObject({ selected: false });
    expect(within(git).getByRole('tab', { name: 'Changes, 3', selected: true })).toBeTruthy();
    expect(within(header()).queryByLabelText('More')).toBeNull();
    await fireEvent.press(within(git).getByRole('tab', { name: 'Branches' }));
    await waitFor(() => expect(within(filesSide()).getAllByTestId('branch-row').map((r) => r.props.accessibilityLabel)).toEqual(['main, current', 'feature/checkout']));
  });

  it('Git’s History opens Git History, lit on the rail', async () => {
    await filesDrawer();
    await fireEvent.press(within(screen.getByLabelText('Activity rail')).getByRole('tab', { name: 'Git' }));
    await pump();
    await fireEvent.press(within(within(filesSide()).getByLabelText('Sidebar views')).getByRole('tab', { name: 'History' }));
    expect(await within(screen.getByLabelText('Activity rail')).findByRole('tab', { name: 'Git History', selected: true })).toBeTruthy();
    expect(within(filesSide()).getAllByTestId('commit-row')).toHaveLength(3);
    expect(within(filesSide()).queryByLabelText('Sidebar views')).toBeNull();
  });

  it('Git History, from the rail, has no tab row of its own', async () => {
    await filesDrawer();
    await fireEvent.press(within(screen.getByLabelText('Activity rail')).getByRole('tab', { name: 'Git History' }));
    await pump();
    expect(within(filesSide()).queryByLabelText('Sidebar views')).toBeNull();
    expect(within(filesSide()).getAllByRole('tab').map((t) => t.props.accessibilityLabel)).toEqual(RAIL);
    expect(within(filesSide()).getAllByTestId('commit-row')).toHaveLength(3);
  });
});

describe('docked in a wide window', () => {
  it('keeps its card as it was: the rail outside, the folder’s header with ⋯, no tab row on Files', async () => {
    await setWindow(1200);
    const env = await toolsFleet();
    stop = env.stop;
    const store = await TabStore.load(new MemoryStorage());
    store.open({ machineId: env.machineId, sessionId: 'ws-1', title: 'Fix the form', cwd: '/home/me/shop' });
    await mountShell(env.fleet, store);
    const card = await screen.findByTestId('docked-right');
    expect(within(card).queryByLabelText('Sidebar views')).toBeNull();
    expect(within(card).queryAllByRole('tab')).toEqual([]);
    expect(within(within(card).getByTestId('files-header')).getAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual(['More']);
    for (const gone of ['Terminal here', 'Git here', 'Memory here']) expect(within(card).queryByLabelText(gone)).toBeNull();
  });

  it('reaches Git and Memory only through the rail, in the card: no header button, no stack screen', async () => {
    await setWindow(1200);
    const env = await toolsFleet();
    stop = env.stop;
    const store = await TabStore.load(new MemoryStorage());
    store.open({ machineId: env.machineId, sessionId: 'ws-1', title: 'Fix the form', cwd: '/home/me/shop' });
    const { screens } = await mountShell(env.fleet, store);
    await pump();
    const card = () => screen.getByTestId('docked-right');
    const headerButtons = () => within(within(card()).getByTestId('files-header')).queryAllByRole('button').map((b) => b.props.accessibilityLabel);
    await fireEvent.press(screen.getByRole('tab', { name: 'Git' }));
    expect(await screen.findByRole('tab', { name: 'Git', selected: true })).toBeTruthy();
    expect(within(within(card()).getByLabelText('Sidebar views')).getByRole('tab', { name: 'Changes, 3', selected: true })).toBeTruthy();
    // Git's header: the folder's name alone (⋯ is the tree's, on Files).
    expect(headerButtons()).toEqual([]);
    await fireEvent.press(screen.getByRole('tab', { name: 'Engram' }));
    expect(await screen.findByRole('tab', { name: 'Engram', selected: true })).toBeTruthy();
    expect(within(card()).getByLabelText('Memory')).toBeTruthy();
    for (const gone of ['Terminal here', 'Git here', 'Memory here']) expect(within(card()).queryByLabelText(gone)).toBeNull();
    expect(screens).toEqual([]);
  });

  it('Git’s row there has History too (the rail stands outside the card), opening Git History', async () => {
    await setWindow(1200);
    const env = await toolsFleet();
    stop = env.stop;
    const store = await TabStore.load(new MemoryStorage());
    store.open({ machineId: env.machineId, sessionId: 'ws-1', title: 'Fix the form', cwd: '/home/me/shop' });
    await mountShell(env.fleet, store);
    await pump();
    await fireEvent.press(screen.getByRole('tab', { name: 'Git' }));
    await pump();
    const card = () => screen.getByTestId('docked-right');
    const git = within(card()).getByLabelText('Sidebar views');
    expect(within(git).getAllByRole('tab').map((t) => t.props.accessibilityLabel)).toEqual(['Changes, 3', 'Branches', 'History']);
    await fireEvent.press(within(git).getByRole('tab', { name: 'History' }));
    await waitFor(() => expect(within(card()).getAllByTestId('commit-row')).toHaveLength(3));
    expect(screen.getByRole('tab', { name: 'Git History', selected: true })).toBeTruthy();
  });
});

describe('on its own (no rail)', () => {
  it('draws no section row on Files; the footer’s branch and ±N reach Git’s sections, with no History (the desktop’s original tabs)', async () => {
    const env = await toolsFleet();
    stop = env.stop;
    await pump();
    const view = env.fleet.snapshot().machines.find((m) => m.machine.id === env.machineId)!;
    await render(
      <FleetProvider fleet={env.fleet}>
        <FilesSidebar top={0} machineId={env.machineId} machineName="Workstation" client={env.fleet.client(env.machineId)!} capabilities={view.capabilities} cwd="/home/me/shop" onScreen={() => undefined} />
      </FleetProvider>,
    );
    await pump();
    expect(screen.queryAllByRole('tab')).toEqual([]);
    expect(screen.queryByLabelText('Sidebar views')).toBeNull();
    await fireEvent.press(screen.getByTestId('files-changed'));
    expect(await screen.findByRole('tab', { name: 'Changes, 3', selected: true })).toBeTruthy();
    expect(screen.getAllByRole('tab').map((t) => t.props.accessibilityLabel)).toEqual(['Changes, 3', 'Branches']);
  });
});

/** A live session with a folder, at `width`, the sidebars' choices on `storage`. */
async function liveShell(width: number, storage: KeyValueStorage = new MemoryStorage()) {
  await setWindow(width);
  const env = await toolsFleet();
  stop = env.stop;
  const tabs = await TabStore.load(new MemoryStorage());
  tabs.open({ machineId: env.machineId, sessionId: 'ws-1', title: 'Fix', cwd: '/home/me/shop' });
  const layout = await LayoutStore.load(storage);
  await mountShell(env.fleet, tabs, layout);
  await pump();
  return { env, layout, storage };
}

describe('the machine the palette opens in the left sidebar', () => {
  const machineRow = () => screen.getByLabelText('Workstation, Connected, 2 sessions');
  async function pickMachine() {
    await fireEvent.press(screen.getByLabelText('Search'));
    const sheet = await screen.findByLabelText('Palette');
    await fireEvent.changeText(within(sheet).getByLabelText('Search commands, workspaces, files…'), 'Workstation');
    await pump();
    const rows = within(screen.getByLabelText('Palette')).getAllByRole('button', { name: /^Workstation/ });
    await fireEvent.press(rows[0]);
    await pump();
  }

  it('opens in the docked sidebar expanded for it, and is forgotten once that sidebar is the compact rail', async () => {
    const { layout } = await liveShell(1200);
    await act(async () => layout.setLeft(false));
    expect(screen.getByTestId('compact-sidebar')).toBeTruthy();
    await pickMachine();
    expect(layout.snapshot().left).toBe(true);
    expect(machineRow().props.accessibilityState).toEqual({ expanded: true });
    // Compacted from its toggle, then expanded again: the machine is not opened a second time.
    await fireEvent.press(screen.getByLabelText('Compact workspace sidebar'));
    expect(screen.queryByLabelText('Search tabs')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Expand workspace sidebar'));
    expect(machineRow().props.accessibilityState).toEqual({ expanded: false });
  });

  it('is forgotten when the window narrows and the docked sidebar becomes a closed drawer', async () => {
    const { layout } = await liveShell(1200);
    await act(async () => layout.setLeft(false));
    await pickMachine();
    expect(machineRow().props.accessibilityState).toEqual({ expanded: true });
    await setWindow(412);
    expect(screen.queryByTestId('docked-left')).toBeNull();
    await fireEvent.press(screen.getByTestId('workspace-chip'));
    await pump();
    expect(machineRow().props.accessibilityState).toEqual({ expanded: false });
  });
});
