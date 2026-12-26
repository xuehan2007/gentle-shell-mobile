import type { Shortcut } from '../keys';
import type { PaletteAction } from '../palette';
import { runPaletteAction, runShortcut, type ShellActions, type ShortcutState } from '../paletteActions';

/** A shell that records the intents asked of it; `switchTab` runs what it is given, as the guard lets it. */
function fakeShell() {
  const calls: unknown[][] = [];
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push([name, ...args]);
    };
  const host: ShellActions = {
    openSession: record('openSession'),
    newSession: record('newSession'),
    startIn: record('startIn'),
    openPage: record('openPage'),
    openRoute: record('openRoute'),
    openConfig: record('openConfig'),
    setOverlay: record('setOverlay'),
    switchTab: (go) => {
      calls.push(['switchTab']);
      go();
    },
    closeTab: record('closeTab'),
    focusMachine: record('focusMachine'),
    openRight: record('openRight'),
    activateTab: record('activateTab'),
    closeOverlay: record('closeOverlay'),
    toggleSide: record('toggleSide'),
    closeAll: record('closeAll'),
    toggleFloating: record('toggleFloating'),
    openTerminal: record('openTerminal'),
    dictate: record('dictate'),
  };
  return { host, calls };
}

const palette = (action: PaletteAction) => {
  const { host, calls } = fakeShell();
  runPaletteAction(action, host);
  return calls;
};

describe('runPaletteAction', () => {
  it('opens a session, a new one, one in a folder, a page and a route', () => {
    expect(palette({ kind: 'session', machineId: 'box', sessionId: 's1', title: 'Fix', cwd: '/repo' })).toEqual([['openSession', 'box', 's1', 'Fix', '/repo']]);
    expect(palette({ kind: 'newSession', machineId: 'box' })).toEqual([['newSession', 'box', undefined]]);
    expect(palette({ kind: 'newSession', machineId: 'box', cwd: '/repo' })).toEqual([['newSession', 'box', '/repo']]);
    expect(palette({ kind: 'newSessionIn', machineId: 'box', cwd: '/repo' })).toEqual([['startIn', 'box', '/repo']]);
    expect(palette({ kind: 'newPage' })).toEqual([['openPage']]);
    expect(palette({ kind: 'open', route: { name: 'Files', machineId: 'box' } })).toEqual([['openRoute', { name: 'Files', machineId: 'box' }]]);
  });

  it('closes the palette, then opens the left sidebar on a machine', () => {
    expect(palette({ kind: 'machine', machineId: 'box' })).toEqual([['setOverlay', null], ['focusMachine', 'box']]);
  });

  it('closes a workspace’s tabs as one tab change, the palette left open', () => {
    expect(palette({ kind: 'closeWorkspace', tabs: ['box:a', 'box:b'] })).toEqual([['switchTab'], ['closeTab', 'box:a'], ['closeTab', 'box:b']]);
  });

  it('docks Agents and the panels in the right sidebar, other overlays over the window', () => {
    expect(palette({ kind: 'overlay', overlay: 'agents' })).toEqual([['setOverlay', null], ['openRight', 'agents']]);
    expect(palette({ kind: 'panel', panel: 'branches' })).toEqual([['setOverlay', null], ['openRight', 'branches']]);
    expect(palette({ kind: 'overlay', overlay: 'usage' })).toEqual([['setOverlay', { kind: 'usage' }]]);
  });

  it('opens the screens: configuration pages in the overlay, the rest as routes, none without their machine', () => {
    expect(palette({ kind: 'screen', screen: 'Settings' })).toEqual([['openConfig', { kind: 'list' }]]);
    expect(palette({ kind: 'screen', screen: 'RemoteAccess' })).toEqual([['openConfig', { kind: 'page', page: 'remote-access' }]]);
    expect(palette({ kind: 'screen', screen: 'About' })).toEqual([['openConfig', { kind: 'page', page: 'about' }]]);
    expect(palette({ kind: 'screen', screen: 'ScanMachine' })).toEqual([['openRoute', { name: 'ScanMachine' }]]);
    expect(palette({ kind: 'screen', screen: 'Memory', machineId: 'box' })).toEqual([['openRoute', { name: 'Memory', machineId: 'box' }]]);
    expect(palette({ kind: 'screen', screen: 'Bots', machineId: 'box' })).toEqual([['openRoute', { name: 'Bots', machineId: 'box' }]]);
    expect(palette({ kind: 'screen', screen: 'Memory' })).toEqual([['setOverlay', null]]);
    expect(palette({ kind: 'screen', screen: 'Bots' })).toEqual([['setOverlay', null]]);
  });

  it('leaves a slash command to the palette', () => {
    expect(palette({ kind: 'slash', machineId: 'box', sessionId: 's1', title: 'Fix', text: '/compact' })).toEqual([]);
  });
});

const STATE: ShortcutState = {
  tabs: ['box:a', 'box:b', 'box:c'],
  active: 'box:b',
  machineId: 'box',
  shownLive: true,
  cwd: '/repo',
  docked: false,
  overlayOpen: false,
  drawerOpen: false,
};

const press = (shortcut: Shortcut, state: Partial<ShortcutState> = {}) => {
  const { host, calls } = fakeShell();
  runShortcut(shortcut, { ...STATE, ...state }, host);
  return calls;
};

describe('runShortcut', () => {
  it('opens the palette, on its workspaces too', () => {
    expect(press({ kind: 'palette' })).toEqual([['setOverlay', { kind: 'palette' }]]);
    expect(press({ kind: 'workspaces' })).toEqual([['setOverlay', { kind: 'palette', category: 'workspaces' }]]);
  });

  it('opens a new tab on the shown machine, in the shown folder, and closes the shown one', () => {
    expect(press({ kind: 'newTab' })).toEqual([['newSession', 'box', '/repo']]);
    expect(press({ kind: 'closeTab' })).toEqual([['switchTab'], ['closeTab', 'box:b']]);
    expect(press({ kind: 'closeTab' }, { active: null })).toEqual([]);
  });

  it('walks the tabs round, from the first with none shown', () => {
    expect(press({ kind: 'nextTab' })).toEqual([['switchTab'], ['activateTab', 'box:c']]);
    expect(press({ kind: 'prevTab' })).toEqual([['switchTab'], ['activateTab', 'box:a']]);
    expect(press({ kind: 'nextTab' }, { active: 'box:c' })).toEqual([['switchTab'], ['activateTab', 'box:a']]);
    expect(press({ kind: 'prevTab' }, { active: 'box:a' })).toEqual([['switchTab'], ['activateTab', 'box:c']]);
    expect(press({ kind: 'nextTab' }, { active: null })).toEqual([['switchTab'], ['activateTab', 'box:a']]);
    expect(press({ kind: 'nextTab' }, { tabs: [], active: null })).toEqual([]);
  });

  it('shows the nth tab and the last one, nothing past the end', () => {
    expect(press({ kind: 'tab', n: 1 })).toEqual([['switchTab'], ['activateTab', 'box:a']]);
    expect(press({ kind: 'lastTab' })).toEqual([['switchTab'], ['activateTab', 'box:c']]);
    expect(press({ kind: 'tab', n: 9 })).toEqual([]);
    expect(press({ kind: 'lastTab' }, { tabs: [] })).toEqual([]);
  });

  it('toggles the right sidebar only for a live tab, the left one always', () => {
    expect(press({ kind: 'toggleFiles' })).toEqual([['toggleSide', 'right']]);
    expect(press({ kind: 'toggleFiles' }, { shownLive: false })).toEqual([]);
    expect(press({ kind: 'toggleCompact' }, { shownLive: false })).toEqual([['toggleSide', 'left']]);
  });

  it('toggles the floating terminal on a wide window, opens the terminal screen on a phone', () => {
    expect(press({ kind: 'terminal' }, { docked: true })).toEqual([['toggleFloating']]);
    expect(press({ kind: 'terminal' })).toEqual([['openTerminal']]);
  });

  it('opens Sessions for a live tab in a folder, Settings always, Agents for a live tab', () => {
    expect(press({ kind: 'sessions' })).toEqual([['setOverlay', { kind: 'sessions' }]]);
    expect(press({ kind: 'sessions' }, { cwd: undefined })).toEqual([]);
    expect(press({ kind: 'sessions' }, { shownLive: false })).toEqual([]);
    expect(press({ kind: 'settings' })).toEqual([['openConfig', { kind: 'list' }]]);
    expect(press({ kind: 'agents' })).toEqual([['setOverlay', null], ['openRight', 'agents']]);
    expect(press({ kind: 'agents' }, { shownLive: false })).toEqual([]);
  });

  it('dictates only when nothing covers the conversation', () => {
    expect(press({ kind: 'dictate' })).toEqual([['dictate']]);
    expect(press({ kind: 'dictate' }, { isFocused: () => true })).toEqual([['dictate']]);
    expect(press({ kind: 'dictate' }, { overlayOpen: true })).toEqual([]);
    expect(press({ kind: 'dictate' }, { isFocused: () => false })).toEqual([]);
  });

  it('asks whether the shell is on top only to dictate', () => {
    const isFocused = jest.fn(() => true);
    press({ kind: 'palette' }, { isFocused });
    expect(isFocused).not.toHaveBeenCalled();
  });

  it('escapes the overlay first, else the open drawer', () => {
    expect(press({ kind: 'escape' }, { overlayOpen: true, drawerOpen: true })).toEqual([['closeOverlay']]);
    expect(press({ kind: 'escape' }, { drawerOpen: true })).toEqual([['closeAll']]);
    expect(press({ kind: 'escape' })).toEqual([]);
  });
});
