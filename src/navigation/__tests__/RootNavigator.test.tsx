import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { MemoryStorage } from '../../machines/store';
import { FleetProvider } from '../../state/FleetContext';
import { TabStore } from '../../state/tabs';
import { TabsProvider } from '../../state/TabsContext';
import { pump } from '../../testing/relayHarness';
import { toolsFleet } from '../../testing/toolsHost';
import { pageMessage } from '../../testing/webviewMock';
import { marksFleet } from '../../shell/testShell';
import { RootNavigator } from '../RootNavigator';

jest.mock('react-native-webview', () => jest.requireActual('../../testing/webviewMock'));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));

describe('RootNavigator', () => {
  it('draws the desktop’s title bar and tab strip, and no bottom tab bar', async () => {
    const env = await marksFleet();
    const tabs = await TabStore.load(new MemoryStorage());
    await render(
      <FleetProvider fleet={env.fleet}>
        <TabsProvider store={tabs}>
          <RootNavigator demo={false} />
        </TabsProvider>
      </FleetProvider>,
    );
    await pump();
    expect(screen.getByTestId('workspace-chip')).toBeTruthy();
    expect(screen.getByLabelText('Open tabs')).toBeTruthy();
    // No session is open: no tab at all, so no bottom tab bar's tabs either.
    expect(screen.queryAllByRole('tab')).toEqual([]);
    for (const old of ['Inbox', 'Machines', 'Stats']) expect(screen.queryByRole('button', { name: old })).toBeNull();
    expect(screen.queryByText('Inbox')).toBeNull();
    await act(async () => env.stop());
  });

  it('attaches to a shell picked in the Terminals list, naming its folder, and opens a new one in the shown folder', async () => {
    const env = await toolsFleet();
    env.host.tools.shell.spawn('/home/me/docs');
    const tabs = await TabStore.load(new MemoryStorage());
    tabs.open({ machineId: env.machineId, sessionId: 'ws-1', title: 'Fix the form', cwd: '/home/me/shop' });
    await render(
      <FleetProvider fleet={env.fleet}>
        <TabsProvider store={tabs}>
          <RootNavigator demo={false} />
        </TabsProvider>
      </FleetProvider>,
    );
    await pump();
    const press = async (label: string | RegExp) => {
      await fireEvent.press(screen.getByLabelText(label));
      await pump();
    };
    await fireEvent.press(screen.getByTestId('workspace-chip'));
    await press(/^Workstation, Connected/);
    await press('Terminal on Workstation');
    expect(screen.getByRole('button', { name: 'New terminal in shop' })).toBeTruthy();
    await press('Terminal in /home/me/docs');
    await act(async () => pageMessage({ type: 'ready', rows: 24, cols: 80 }));
    await pump();
    expect(screen.getByLabelText('docs · Workstation')).toBeTruthy();
    expect(env.sent('terminal_attach').map((m) => m.terminal)).toEqual(['t-1']);
    expect(env.sent('terminal_open')).toEqual([]);
    await act(async () => env.stop());
  });
});
