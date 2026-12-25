import { act, fireEvent, render, screen, within } from '@testing-library/react-native';

import es from '../locales/es.json';
import { MemoryStorage } from '../../machines/store';
import { RootNavigator } from '../../navigation/RootNavigator';
import { MachinesScreen } from '../../screens/MachinesScreen';
import { SettingsPageScreen, SettingsScreen } from '../../screens/SettingsScreen';
import { marksFleet } from '../../shell/testShell';
import { FleetProvider } from '../../state/FleetContext';
import { TabStore } from '../../state/tabs';
import { TabsProvider } from '../../state/TabsContext';
import { fakeRelay, pump } from '../../testing/relayHarness';
import { ProvidersPanel } from '../../providers/ProvidersScreen';
import { getLanguage, getPreference, LANGUAGE_KEY, resetLanguageForTest, setLanguageForTest } from '../store';

const mockStored = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: async (key: string) => mockStored.get(key) ?? null,
    setItem: async (key: string, value: string) => void mockStored.set(key, value),
    removeItem: async (key: string) => void mockStored.delete(key),
  },
}));
jest.mock('react-native-webview', () => jest.requireActual('../../testing/webviewMock'));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true), getStringAsync: jest.fn(async () => '') }));
jest.mock('expo-screen-capture', () => ({ preventScreenCaptureAsync: jest.fn(async () => undefined), allowScreenCaptureAsync: jest.fn(async () => undefined) }));

/** The desktop's Spanish, read from the catalog the phone copied it into. */
const ES = es as Record<string, string>;

afterEach(() => {
  resetLanguageForTest();
  mockStored.clear();
});

async function app(open?: { sessionId: string }) {
  const env = await marksFleet();
  const tabs = await TabStore.load(new MemoryStorage());
  if (open) tabs.open({ machineId: env.machineId, sessionId: open.sessionId, title: '' });
  await render(
    <FleetProvider fleet={env.fleet}>
      <TabsProvider store={tabs}>
        <RootNavigator demo={false} />
      </TabsProvider>
    </FleetProvider>,
  );
  await pump();
  return env;
}

describe('the interface in Spanish', () => {
  it('uses the desktop’s exact Spanish words where the desktop has them', () => {
    expect(ES['workspace.tabs.search_placeholder']).toBe('Buscar pestañas');
    expect(ES['session.tab.placeholder']).toBe('¿Qué cocinamos?');
    expect(ES['session.todo.panel_tasks']).toBe('Tareas');
    expect(ES['settings.appearance.layout.tool.sessions']).toBe('Sesiones');
    expect(ES['settings.models.profiles']).toBe('Perfiles');
    expect(ES['providers.title']).toBe('Proveedores');
    expect(ES['settings.appearance.layout.tool.configuration']).toBe('Configuración');
  });

  it('draws the shell, its drawer and a conversation with its composer in Spanish', async () => {
    setLanguageForTest('es');
    const env = await app({ sessionId: 'i1' });
    await act(async () => fireEvent.press(screen.getByTestId('workspace-chip')));
    await pump();
    expect(screen.getAllByPlaceholderText(ES['workspace.tabs.search_placeholder']).length).toBeGreaterThan(0);
    expect(screen.getByLabelText(ES['workspace.tabs.list'])).toBeTruthy();
    expect(screen.getByLabelText(ES['workspace.tabs.new'])).toBeTruthy();
    expect(screen.getByPlaceholderText(ES['session.tab.placeholder'])).toBeTruthy();
    expect(screen.getByLabelText(ES['session.tab.composer_label'])).toBeTruthy();
    expect(screen.getAllByText(ES['workspace.machines.section'].toUpperCase()).length).toBeGreaterThan(0);
    // Nothing of it is left in English.
    expect(screen.queryByPlaceholderText('Search tabs')).toBeNull();
    expect(screen.queryByPlaceholderText('What are we cooking?')).toBeNull();
    await act(async () => env.stop());
  });

  it('shows the plan as the desktop’s “Tareas” and the menu’s screens in Spanish', async () => {
    setLanguageForTest('es');
    const env = await app({ sessionId: 'i1' });
    await act(async () => fireEvent.press(screen.getByRole('button', { name: ES['native.shell.menu'] })));
    await pump();
    const menu = screen.getByLabelText(`Hoja ${ES['native.shell.menu']}`);
    for (const key of ['palette.commands.sessions', 'palette.commands.profiles', 'palette.commands.providers', 'palette.commands.settings']) {
      expect(within(menu).getByText(ES[key])).toBeTruthy();
    }
    expect(ES['session.todo.panel_tasks']).toBe('Tareas');
    await act(async () => env.stop());
  });

  it('draws Settings, its General page and Remote access in Spanish', async () => {
    setLanguageForTest('es');
    const env = await marksFleet();
    await render(
      <FleetProvider fleet={env.fleet}>
        <SettingsScreen onOpen={() => undefined} />
      </FleetProvider>,
    );
    for (const key of ['settings.nav.general', 'settings.nav.appearance', 'settings.nav.agents', 'settings.nav.models', 'settings.nav.remote_access', 'settings.nav.about']) {
      expect(screen.getByText(ES[key])).toBeTruthy();
    }
    await act(async () => env.stop());
  });

  it('draws Settings › General in Spanish, with the language choice', async () => {
    setLanguageForTest('es');
    const env = await marksFleet();
    await render(
      <FleetProvider fleet={env.fleet}>
        <SettingsPageScreen page="general" demo={false} />
      </FleetProvider>,
    );
    await pump();
    expect(screen.getByText(ES['settings.language.title'])).toBeTruthy();
    expect(screen.getByText(ES['settings.general.runs_on.section'])).toBeTruthy();
    expect(screen.getByText(ES['settings.general.diagnostics.section'])).toBeTruthy();
    await act(async () => env.stop());
  });

  it('draws Remote access’s machines in Spanish', async () => {
    setLanguageForTest('es');
    const env = await marksFleet();
    await render(
      <FleetProvider fleet={env.fleet}>
        <MachinesScreen />
      </FleetProvider>,
    );
    await pump();
    expect(screen.getByText(ES['workspace.machines.section'])).toBeTruthy();
    expect(screen.getByText(ES['workspace.machines.add'])).toBeTruthy();
    expect(screen.getAllByText(ES['settings.remote.machines.connected']).length).toBeGreaterThan(0);
    await act(async () => env.stop());
  });
});

describe('Providers in Spanish', () => {
  it('lists a machine’s providers with the desktop’s Spanish words', async () => {
    setLanguageForTest('es');
    const relay = fakeRelay({ hello: { type: 'hello', version: 1, login: true }, sessions: [] });
    await render(<ProvidersPanel client={relay.client} machine="Workstation" demo={false} />);
    await pump();
    expect(screen.getByText(ES['providers.title'])).toBeTruthy();
    expect(screen.getByPlaceholderText(ES['providers.search.placeholder'])).toBeTruthy();
    expect(screen.getAllByText(ES['providers.sign_in']).length).toBeGreaterThan(0);
    expect(screen.queryByText('Providers')).toBeNull();
    screen.unmount();
  });
});

describe('the language setting', () => {
  it('offers System, English and Español, applies a choice live and saves it', async () => {
    const env = await marksFleet();
    await render(
      <FleetProvider fleet={env.fleet}>
        <SettingsPageScreen page="general" demo={false} />
      </FleetProvider>,
    );
    await pump();
    // The interface language comes first; the dictation language (Voice) follows with its own choices.
    expect(screen.getAllByRole('radio').map((r) => r.props.accessibilityLabel)).toEqual(['System', 'English', 'Español', '简体中文', 'Same as the app', 'English', 'Español', '简体中文']);
    expect(screen.getByRole('radio', { name: 'System' }).props.accessibilityState.selected).toBe(true);
    expect(screen.getByText('Interface language')).toBeTruthy();
    expect(screen.getByText('Where agents run')).toBeTruthy();

    await act(async () => fireEvent.press(screen.getAllByRole('radio', { name: 'Español' })[0]));
    await pump();
    expect(getLanguage()).toBe('es');
    expect(getPreference()).toBe('es');
    expect(mockStored.get(LANGUAGE_KEY)).toBe('es');
    // Live: the page already speaks Spanish, without a reload.
    expect(screen.getByText(ES['settings.general.runs_on.section'])).toBeTruthy();
    expect(screen.queryByText('Where agents run')).toBeNull();

    expect(screen.getByRole('radio', { name: ES['native.settings.language.system'] })).toBeTruthy();
    await act(async () => fireEvent.press(screen.getAllByRole('radio', { name: 'English' })[0]));
    await pump();
    expect(getLanguage()).toBe('en');
    expect(mockStored.get(LANGUAGE_KEY)).toBe('en');
    expect(screen.getByText('Where agents run')).toBeTruthy();
    await act(async () => env.stop());
  });
});
