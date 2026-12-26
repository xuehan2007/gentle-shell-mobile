import { act, fireEvent, render, screen } from '@testing-library/react-native';

import es from '../locales/es.json';
import { BotsScreen } from '../../bots/ui/BotsScreen';
import { DesktopLink } from '../../controls/desktopLink';
import { FileViewer } from '../../files/ui/FileViewer';
import { FilesScreen } from '../../files/ui/FilesScreen';
import { GitScreen } from '../../git/ui/GitScreen';
import { MemoryScreen } from '../../memory/ui/MemoryScreen';
import { ProfilesEditor } from '../../profiles/ProfilesEditor';
import { MachinesScreen } from '../../screens/MachinesScreen';
import { marksFleet } from '../../shell/testShell';
import { FleetProvider } from '../../state/FleetContext';
import { TerminalScreen } from '../../terminal/ui/TerminalScreen';
import { TerminalsScreen } from '../../terminal/ui/TerminalsScreen';
import { fakeRelay, pump } from '../../testing/relayHarness';
import { toolsFleet } from '../../testing/toolsHost';
import { pageMessage } from '../../testing/webviewMock';
import { resetLanguageForTest, setLanguageForTest } from '../store';

jest.mock('react-native-webview', () => jest.requireActual('../../testing/webviewMock'));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true), getStringAsync: jest.fn(async () => '') }));

const ES = es as Record<string, string>;
const fill = (key: string, params: Record<string, string | number>) => ES[key].replace(/\{(\w*)\}/g, (_, name: string) => String(params[name]));

let stop: (() => void) | null = null;
beforeEach(() => setLanguageForTest('es'));
afterEach(async () => {
  await act(async () => stop?.());
  stop = null;
  resetLanguageForTest();
});

async function tools(node: (machineId: string) => React.ReactElement, flags = {}) {
  const env = await toolsFleet(flags);
  stop = env.stop;
  await render(<FleetProvider fleet={env.fleet}>{node(env.machineId)}</FleetProvider>);
  await pump();
  return env;
}

describe('the Profiles editor in Spanish', () => {
  async function open(prepare?: (fake: ReturnType<typeof fakeRelay>['host']['desktop']) => void) {
    const relay = fakeRelay({ sessions: [{ id: 's1', title: 'Fix', cwd: '/home/me/shop', state: 'idle' }] });
    await pump();
    prepare?.(relay.host.desktop);
    const link = new DesktopLink(relay.client, 's1');
    stop = () => {
      link.stop();
      relay.client.close();
    };
    await render(<ProfilesEditor link={link} machine="Workstation" session folder="/home/me/shop" />);
    await pump();
    return relay;
  }

  it('draws its header, list, routes and footer with the desktop’s Spanish words', async () => {
    await open();
    expect(screen.getByText(ES['profiles.title'])).toBeTruthy();
    expect(screen.getByText(ES['profiles.header.hint'])).toBeTruthy();
    expect(screen.getByText('Gentle Shell en Workstation')).toBeTruthy();
    expect(screen.getByRole('button', { name: `balanced, ${ES['profiles.chip.default']}` })).toBeTruthy();
    for (const key of ['profiles.list.new', 'profiles.list.duplicate', 'profiles.list.delete', 'profiles.footer.save', 'profiles.footer.make_default', 'profiles.footer.use_session', 'profiles.footer.pin_repo', 'profiles.footer.publish', 'profiles.footer.clear_session', 'profiles.table.all_fast']) {
      expect(screen.getByRole('button', { name: ES[key] })).toBeTruthy();
    }
    expect(screen.getAllByText(ES['profiles.mode.label']).length).toBeGreaterThan(0);
    expect(screen.getAllByText(ES['profiles.controlled.label']).length).toBeGreaterThan(0);
    expect(screen.getByText(ES['profiles.row.every_agent'])).toBeTruthy();
    expect(screen.getByText(ES['profiles.row.sets_all'])).toBeTruthy();
    // A test id stays the same in every language.
    expect(screen.getByTestId('route-every agent')).toBeTruthy();
    expect(screen.getByText(fill('native.profiles.pins_for', { folder: '/home/me/shop' }))).toBeTruthy();
    expect(screen.queryByText('Profiles')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('refuses to delete the default profile, in Spanish, and writes nothing', async () => {
    const relay = await open();
    const before = relay.sent('desktop').length;
    await act(async () => fireEvent.press(screen.getByRole('button', { name: ES['profiles.list.delete'] })));
    await pump();
    expect(screen.getByText('El perfil balanced está activo. Aplica otro perfil antes de eliminarlo.')).toBeTruthy();
    expect(screen.queryByText(ES['profiles.confirm.delete_title'])).toBeNull();
    expect(relay.sent('desktop').slice(before).filter((m) => !String(m.payload).includes('"get_'))).toEqual([]);
  });

  it('says a store reported invalid can’t be opened, in Spanish', async () => {
    await open((fake) => (fake.storeStatus.profiles = 'invalid'));
    expect(screen.getByText(ES['native.profiles.invalid_store'])).toBeTruthy();
    expect(ES['native.profiles.invalid_store']).toBe('No se pueden abrir los perfiles de agentes porque Gentle Shell informa que su store de perfiles no es válido. Corrige o quita profiles.json y vuelve a abrir Perfiles.');
  });
});

describe('the machines in Spanish', () => {
  it('draws the list and the add form, and says in Spanish why a taken address is refused', async () => {
    const env = await marksFleet();
    stop = env.stop;
    await render(
      <FleetProvider fleet={env.fleet}>
        <MachinesScreen />
      </FleetProvider>,
    );
    await pump();
    expect(screen.getByText(ES['workspace.machines.add'])).toBeTruthy();
    expect(screen.getByText(ES['native.machines.add_description'])).toBeTruthy();
    expect(screen.getByPlaceholderText(ES['native.machines.name_optional'])).toBeTruthy();
    await act(async () => fireEvent.changeText(screen.getByLabelText(ES['native.machines.address']), 'box'));
    await act(async () => fireEvent.press(screen.getByRole('button', { name: ES['settings.remote.machines.add'] })));
    await pump();
    expect(screen.getByRole('alert')).toHaveTextContent('Workstation ya usa box:47471');
    expect(screen.queryByText(/already uses/)).toBeNull();
  });
});

describe('the terminal in Spanish', () => {
  it('names the key row’s arrows and symbols, and the shell’s state, in Spanish', async () => {
    await tools((machineId) => <TerminalScreen machineId={machineId} cwd="/home/me/shop" />);
    expect(screen.getByText(ES['native.terminal.status.idle'])).toBeTruthy();
    for (const key of ['up', 'down', 'left', 'right', 'pipe', 'slash', 'dash', 'tilde']) {
      expect(screen.getByLabelText(ES[`native.terminal.key.${key}`])).toBeTruthy();
    }
    // Key names stay as they are.
    expect(screen.getByLabelText('Esc')).toBeTruthy();
    expect(screen.getByLabelText('Ctrl')).toBeTruthy();
    expect(screen.queryByLabelText('Up arrow')).toBeNull();
    await act(async () => pageMessage({ type: 'ready', rows: 30, cols: 80 }));
    await pump();
    expect(screen.getByRole('button', { name: ES['native.terminal.end_this'] })).toBeTruthy();
    expect(screen.getByText(ES['native.terminal.end'])).toBeTruthy();
  });

  it('lists the shells with New terminal and the hint in Spanish', async () => {
    await tools((machineId) => <TerminalsScreen machineId={machineId} onOpen={() => undefined} />);
    expect(screen.getByRole('button', { name: 'Terminal nueva en ~' })).toBeTruthy();
    expect(screen.getByText(ES['native.terminal.hint'])).toBeTruthy();
  });

  it('says in Spanish when the machine has no terminals', async () => {
    await tools((machineId) => <TerminalScreen machineId={machineId} />, { terminalSessions: false });
    expect(screen.getByText(ES['native.terminal.unavailable'])).toBeTruthy();
  });
});

describe('files in Spanish', () => {
  it('lists a folder with its entries described in Spanish', async () => {
    await tools((machineId) => <FilesScreen machineId={machineId} onOpenFile={() => undefined} />);
    expect(screen.getAllByTestId('fs-entry').map((e) => e.props.accessibilityLabel)).toEqual(['blog, carpeta', 'fresh, carpeta', 'shop, carpeta', '.bashrc, archivo, oculto', 'notes.md, archivo']);
    expect(screen.getByLabelText(ES['native.files.up'])).toBeTruthy();
  });

  it('shows a file with its line count, read-only and Copy Path in Spanish', async () => {
    await tools((machineId) => <FileViewer machineId={machineId} path="/home/me/notes.md" />);
    expect(screen.getByRole('button', { name: ES['files.tree.menu_copy_path'] })).toBeTruthy();
    expect(screen.getByText(new RegExp(`${ES['native.files.read_only']}$`))).toBeTruthy();
    expect(screen.getByRole('button', { name: ES['native.files.show_source'] })).toBeTruthy();
    expect(screen.queryByText(/read-only/)).toBeNull();
  });
});

describe('Git in Spanish', () => {
  it('groups the changes and names the tabs and branches in Spanish', async () => {
    await tools((machineId) => <GitScreen machineId={machineId} cwd="/home/me/shop" />);
    expect(screen.getByLabelText(`${ES['files.changes.staged']}, 1 ${ES['files.changes.file.one']}`)).toBeTruthy();
    expect(screen.getByLabelText(`${ES['files.changes.untracked']}, 1 ${ES['files.changes.file.one']}`)).toBeTruthy();
    expect(screen.getByLabelText('README.md, modificado, mostrar su diff')).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByLabelText(ES['files.tree.tab.branches'])));
    await pump();
    expect(screen.getByLabelText('main, rama actual, sigue a origin/main')).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByLabelText(ES['files.tree.tab.history'])));
    await pump();
    expect(screen.getAllByText(/Zoë · (hace |ayer|ahora mismo)/).length).toBeGreaterThan(0);
  });
});

describe('bots in Spanish', () => {
  it('lists the bots and draws New bot with the desktop’s Spanish words', async () => {
    await tools((machineId) => <BotsScreen machineId={machineId} onOpenBot={() => undefined} />);
    expect(screen.getByText('Bots · Workstation')).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByRole('button', { name: ES['bots.new'] })));
    await pump();
    expect(screen.getByText(fill('bots.new.title', { '': 'Workstation' }))).toBeTruthy();
    expect(screen.getByLabelText(ES['bots.new.instructions'])).toBeTruthy();
    expect(screen.getByPlaceholderText(ES['bots.new.instructions_placeholder'])).toBeTruthy();
    expect(screen.getByLabelText(ES['bots.create'])).toBeTruthy();
    expect(screen.getByText(ES['native.bots.what_is'])).toBeTruthy();
    expect(screen.queryByText('New bot')).toBeNull();
  });

  it('says in Spanish when private bots are not available', async () => {
    await tools((machineId) => <BotsScreen machineId={machineId} onOpenBot={() => undefined} />, { botDefinitions: false });
    expect(screen.getByText(ES['bots.note.unavailable'])).toBeTruthy();
  });
});

describe('memory in Spanish', () => {
  it('searches and picks projects in Spanish', async () => {
    await tools((machineId) => <MemoryScreen machineId={machineId} />);
    expect(screen.getByPlaceholderText(ES['native.memory.search'])).toBeTruthy();
    expect(screen.getByLabelText(fill('native.memory.project_named', { project: ES['memory.scope.all_projects'] }))).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByLabelText(fill('native.memory.project_named', { project: ES['memory.scope.all_projects'] }))));
    expect(screen.getByLabelText('shop, 2 memorias')).toBeTruthy();
  });
});
