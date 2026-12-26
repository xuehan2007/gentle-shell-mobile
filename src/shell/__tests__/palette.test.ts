import type { MachineView } from '../../machines/fleet';
import { NO_CAPABILITIES, parseCapabilities } from '../../relay/capabilities';
import { tabKey, type TabsState } from '../../state/tabs';
import { fuzzyScore, PALETTE_CATEGORIES, paletteRows, type PaletteCategory } from '../palette';

const ws: MachineView = {
  machine: { id: 'm1', name: 'Workstation', host: 'box', port: 47471 },
  state: 'connected',
  sessions: [
    { id: 's1', title: 'Fix the login form', cwd: '/home/me/shop', state: 'waiting' },
    { id: 's2', title: 'Release notes', cwd: '/home/me/docs', state: 'working' },
  ],
  reason: null,
  capabilities: parseCapabilities({ engram: true, botDefinitions: true }),
  via: null,
  unreachable: [],
};
const off: MachineView = { ...ws, machine: { id: 'm2', name: 'Laptop', host: 'lap', port: 47471 }, state: 'unreachable', sessions: [], capabilities: NO_CAPABILITIES };
const tabs: TabsState = { tabs: [{ machineId: 'm1', sessionId: 's1', title: 'Fix the login form', cwd: '/home/me/shop' }], active: tabKey('m1', 's1') };

const titles = (query: string) => paletteRows(query, [ws, off], tabs).map((r) => `${r.group}: ${r.title}`);

describe('fuzzyScore (core fuzzy.rs)', () => {
  it('prefers a substring by its position, else a subsequence by its gaps', () => {
    expect(fuzzyScore('', 'anything')).toBe(0);
    expect(fuzzyScore('log', 'Fix the login form')).toBe(8);
    expect(fuzzyScore('ftf', 'Fix the login form')).toBe(100 + 4 + 10);
    expect(fuzzyScore('zzz', 'Fix the login form')).toBeNull();
  });
});

describe('paletteRows: the shown session’s folder (rows.rs file_rows, branch_rows)', () => {
  const folder = {
    machineId: 'm1',
    root: '/home/me/shop',
    files: ['src/ui/Button.tsx', 'README.md', 'docs/readme-old.md', 'package.json'],
    branches: [
      { name: 'feature/readme', commit: 'a1', upstream: null, current: false },
      { name: 'main', commit: 'b2', upstream: 'origin/main', current: true },
    ],
  };
  const rows = (query: string) => paletteRows(query, [ws, off], tabs, folder);

  it('lists its files and branches only once something is typed', () => {
    expect(rows('').some((r) => r.group === 'Files' || r.group === 'Branches')).toBe(false);
  });

  it('ranks its files and opens one in the viewer', () => {
    const files = rows('readme').filter((r) => r.group === 'Files');
    expect(files.map((r) => [r.title, r.detail])).toEqual([
      ['README.md', ''],
      ['readme-old.md', 'docs'],
    ]);
    expect(files[0].action).toEqual({ kind: 'open', route: { name: 'File', machineId: 'm1', path: '/home/me/shop/README.md' } });
  });

  it('lists its local branches, the current one first and marked, and opens the drawer’s Branches (no switching from the phone)', () => {
    const branches = rows('a').filter((r) => r.group === 'Branches');
    expect(branches.map((r) => [r.title, r.meta, r.current])).toEqual([
      ['main', 'current', true],
      ['feature/readme', '', false],
    ]);
    expect(branches[1].action).toEqual({ kind: 'panel', panel: 'branches' });
  });

  it('caps files at 8 and branches at 5, as the desktop’s All view does', () => {
    const many = { ...folder, files: Array.from({ length: 20 }, (_, i) => `f${i}.ts`), branches: Array.from({ length: 9 }, (_, i) => ({ name: `b${i}f`, commit: '', upstream: null, current: false })) };
    const found = paletteRows('f', [ws, off], tabs, many);
    expect(found.filter((r) => r.group === 'Files')).toHaveLength(8);
    expect(found.filter((r) => r.group === 'Branches')).toHaveLength(5);
  });
});

describe('paletteRows: All (rows.rs refresh_rows 15-43)', () => {
  it('lists the workspaces with their tab counts and the current mark, then the commands, the Gentle Shell section first', () => {
    const rows = paletteRows('', [ws, off], tabs);
    expect(rows.slice(0, 2).map((r) => [r.group, r.title, r.meta, r.icon, r.current])).toEqual([
      ['Workspaces', 'shop', '1 tab · current', 'check', true],
      ['Workspaces', 'docs', '0 tabs', 'layers', false],
    ]);
    expect(rows[1].action).toEqual({ kind: 'session', machineId: 'm1', sessionId: 's2', title: 'Release notes', cwd: '/home/me/docs' });
    const gentle = rows.filter((r) => r.group === 'Gentle Shell');
    expect(gentle.map((r) => [r.title, r.detail])).toEqual([
      ['Agents', 'Helpers working for this session'],
      ['Profiles', 'Model and effort per agent; profiles as tabs'],
      ['Sessions', 'Resume a previous conversation'],
      ['Memory', 'Browse and search Engram, the persistent memory'],
      ['Usage & stats', 'Subscription windows and local token/cost stats'],
      ['Providers', 'Sign in with a subscription or an API key'],
      ['Settings', 'Gentle Shell configuration'],
      ['Add a machine', 'Pair with another machine or add a server, in Configuration › Remote access'],
    ]);
    expect(gentle[0].action).toEqual({ kind: 'overlay', overlay: 'agents' });
    expect(gentle[1].action).toEqual({ kind: 'open', route: { name: 'Profiles', machineId: 'm1', sessionId: 's1' } });
    expect(gentle[2].action).toEqual({ kind: 'overlay', overlay: 'sessions' });
    // Memory is docked in the right panel: the shown tab's machine's opens there.
    expect(gentle[3].action).toEqual({ kind: 'panel', panel: 'memory' });
    expect(gentle[4].action).toEqual({ kind: 'overlay', overlay: 'usage' });
    // Providers is one of the desktop's overlays.
    expect(gentle[5].action).toEqual({ kind: 'overlay', overlay: 'providers' });
    // No tabs, machines, folders, files or branches in All until something is typed (tabs have their own category).
    expect(rows.some((r) => ['Tabs', 'Machines', 'Recent folders', 'Files', 'Branches'].includes(r.group))).toBe(false);
    expect(rows.filter((r) => r.group === 'Gentle Shell' || r.group === 'Commands').length).toBeLessThanOrEqual(12);
  });

  it('opens Usage as an overlay with no tab shown too, and another machine’s Memory as its screen', () => {
    const none: TabsState = { tabs: [], active: null };
    const rows = paletteRows('', [ws, off], none);
    expect(rows.find((r) => r.key === 'command:usage')?.action).toEqual({ kind: 'overlay', overlay: 'usage' });
    // No shown tab: the drawer has no folder to dock Memory for, so the machine's own screen opens.
    expect(rows.find((r) => r.key === 'command:memory')?.action).toEqual({ kind: 'screen', screen: 'Memory', machineId: 'm1' });
  });

  it('opens Files and Git changes in the drawer when the shown tab’s machine offers them (commands.rs 393-404)', () => {
    const tools: MachineView = { ...ws, capabilities: parseCapabilities({ engram: true, files: true, exec: true }) };
    const rows = paletteRows('', [tools], tabs, undefined, 'commands');
    expect(rows.find((r) => r.key === 'command:files')).toMatchObject({ title: 'Files', detail: 'Show or hide the Files panel', action: { kind: 'panel', panel: 'files' } });
    expect(rows.find((r) => r.key === 'command:git-changes')).toMatchObject({ title: 'Git changes', detail: 'Show or hide Changes and Branches', action: { kind: 'panel', panel: 'changes' } });
    // Not without them.
    expect(paletteRows('', [ws], tabs, undefined, 'commands').some((r) => r.key === 'command:files' || r.key === 'command:git-changes')).toBe(false);
  });

  it('offers “Open a page…”, the browser’s blank card, with or without a tab', () => {
    expect(paletteRows('', [ws, off], tabs, undefined, 'commands').find((r) => r.key === 'command:open-page')).toMatchObject({
      icon: 'globe',
      title: 'Open a page…',
      detail: 'A web page in the browser card: http:// and https:// addresses',
      action: { kind: 'newPage' },
    });
    expect(paletteRows('page', [], { tabs: [], active: null }).map((r) => r.key)).toContain('command:open-page');
  });

  it('adds the machines once something is typed, and filters', () => {
    expect(titles('release')).toEqual(['Machines: Workstation', 'Machines: Release notes']);
    expect(titles('usage')).toEqual(['Gentle Shell: Usage & stats']);
    expect(paletteRows('appear', [ws, off], tabs).map((r) => [r.title, r.action])).toEqual([['Appearance', { kind: 'open', route: { name: 'SettingsPage', page: 'appearance' } }]]);
  });
});

describe('paletteRows: categories', () => {
  const folder = { machineId: 'm1', root: '/home/me/shop', files: ['README.md', 'src/a.ts'], branches: [{ name: 'main', commit: 'b2', upstream: null, current: true }] };
  const of = (category: PaletteCategory, query = '') => paletteRows(query, [ws, off], tabs, folder, category).map((r) => `${r.group}: ${r.title}`);

  it('Tabs lists the open tabs', () => {
    expect(of('tabs')).toEqual(['Tabs: Fix the login form']);
  });

  it('Tabs leaves out the tabs of a machine that is not connected, as the home’s search does; its remembered workspace stays', () => {
    const both: TabsState = { tabs: [...tabs.tabs, { machineId: 'm2', sessionId: 'x1', title: 'Laptop notes', cwd: '/home/lap/notes' }], active: tabKey('m1', 's1') };
    const remembered = { m2: ['/home/lap/notes'] };
    expect(paletteRows('', [ws, off], both, folder, 'tabs').map((r) => r.title)).toEqual(['Fix the login form']);
    expect(paletteRows('notes', [ws, off], both, folder, 'tabs')).toEqual([]);
    // A tab whose machine is unknown to the fleet is left out too.
    expect(paletteRows('', [ws], both, folder, 'tabs').map((r) => r.title)).toEqual(['Fix the login form']);
    // Connected again, its tab lists again.
    expect(paletteRows('', [ws, { ...off, state: 'connected' }], both, folder, 'tabs').map((r) => r.title)).toEqual(['Fix the login form', 'Laptop notes']);
    // The workspaces keep the remembered one, as before.
    expect(paletteRows('', [ws, off], both, folder, 'workspaces', undefined, undefined, remembered).filter((r) => r.group === 'Workspaces').map((r) => r.title)).toContain('notes');
  });

  it('Workspaces starts with each machine: a connected one opens its new-session form, another only shows its state', () => {
    const start = (query: string) => paletteRows(query, [ws, off], tabs, folder, 'workspaces').filter((r) => r.group === 'Machines');
    expect(start('').map((r) => [r.title, r.meta, r.detail, r.disabled ?? false])).toEqual([
      ['Workstation', '', 'Choose a folder for the agent', false],
      ['Laptop', 'Unreachable', '', true],
    ]);
    expect(start('')[0].action).toEqual({ kind: 'newSession', machineId: 'm1' });
    expect(start('lapt').map((r) => r.title)).toEqual(['Laptop']);
  });

  it('Workspaces offers “Add a machine” when there is none', () => {
    const rows = paletteRows('', [], { tabs: [], active: null }, undefined, 'workspaces');
    expect(rows.map((r) => [r.group, r.title, r.action])).toEqual([['Machines', 'Add a machine', { kind: 'screen', screen: 'RemoteAccess' }]]);
  });

  it('Workspaces lists the machines, every workspace and the recent folders to start a session in', () => {
    expect(of('workspaces')).toEqual(['Machines: Workstation', 'Machines: Laptop', 'Workspaces: shop', 'Workspaces: docs', 'Recent folders: shop', 'Recent folders: docs']);
  });

  it('Workspaces lists the remembered empty ones too; choosing one opens the new-session form on its machine', () => {
    const remembered = { m1: ['/home/x/webapp', '/home/me/shop'], m2: ['/'] };
    const rows = paletteRows('', [ws, off], tabs, folder, 'workspaces', undefined, undefined, remembered).filter((r) => r.group === 'Workspaces');
    expect(rows.map((r) => r.title)).toEqual(['shop', 'docs', 'webapp', '/']);
    expect(rows.slice(2).map((r) => [r.meta, r.action, r.workspace])).toEqual([
      ['0 tabs', { kind: 'newSession', machineId: 'm1', cwd: '/home/x/webapp' }, { key: 'm1:/home/x/webapp', name: 'webapp', tabs: [] }],
      ['0 tabs', { kind: 'newSession', machineId: 'm2', cwd: '/' }, { key: 'm2:/', name: '/', tabs: [] }],
    ]);
    // A remembered folder that holds sessions keeps opening them; All finds the empty ones too.
    expect(rows[0].action).toMatchObject({ kind: 'session', sessionId: 's1' });
    expect(paletteRows('webap', [ws, off], tabs, undefined, 'all', undefined, undefined, remembered).find((r) => r.group === 'Workspaces')).toMatchObject({ title: 'webapp', action: { kind: 'newSession', machineId: 'm1' } });
    // Without remembered folders, as before.
    expect(of('workspaces').filter((row) => !row.startsWith('Machines'))).toEqual(['Workspaces: shop', 'Workspaces: docs', 'Recent folders: shop', 'Recent folders: docs']);
  });

  it('Commands lists the commands only', () => {
    expect(of('commands').every((t) => t.startsWith('Gentle Shell:') || t.startsWith('Commands:'))).toBe(true);
    expect(of('commands')).toContain('Commands: Bots');
  });

  it('Files and Branches list the shown folder’s without typing', () => {
    expect(of('files')).toEqual(['Files: README.md', 'Files: a.ts']);
    expect(of('branches')).toEqual(['Branches: main']);
  });

  it('names each category and its placeholder as the desktop does', () => {
    expect(PALETTE_CATEGORIES.map((c) => [c.label, c.placeholder])).toEqual([
      ['All', 'Search commands, workspaces, files…'],
      ['Commands', 'Type a command or screen…'],
      ['Workspaces', 'Find or create a workspace…'],
      ['Tabs', 'Find a tab by title or workspace…'],
      ['Files', 'Find a file…'],
      ['Branches', 'Find a branch…'],
    ]);
  });
});
