import type { MachineView } from '../../machines/fleet';
import { NO_CAPABILITIES, parseCapabilities } from '../../relay/capabilities';
import type { SessionEntry } from '../../relay/protocol';
import { tabKey, type TabsState } from '../../state/tabs';
import { botGroups, placeSessions, searchSidebar, sessionMark, sessionTitle, sidebarMachines, sidebarWorkspaces } from '../sidebar';

function machine(id: string, name: string, sessions: SessionEntry[], over: Partial<MachineView> = {}): MachineView {
  return {
    machine: { id, name, host: `${id}.ts.net`, port: 47471 },
    state: 'connected',
    sessions,
    reason: null,
    capabilities: NO_CAPABILITIES,
    via: null,
    unreachable: [],
    ...over,
  };
}

const ws = machine('m1', 'Workstation', [
  { id: 's1', title: 'Fix the form', cwd: '/home/me/shop', state: 'waiting' },
  { id: 's2', title: 'Write notes', cwd: '/home/me/docs', state: 'working' },
  { id: 's3', title: 'Tidy', cwd: '/home/me/shop/', state: 'idle' },
  { id: 's4', title: 'Loose one', state: 'error', error: 'boom' },
]);
const laptop = machine('m2', 'Laptop', [{ id: 'l1', title: 'Shop on laptop', cwd: '/home/me/shop', state: 'idle' }]);

const none: TabsState = { tabs: [], active: null };

describe('the sidebar search (accordion.rs, machines.rs machines_section and other_folders_group, bots.rs)', () => {
  const lists = { m1: { bots: [{ id: 'b1', name: 'Changelog keeper', cwd: '/home/me/shop' }] } } as never;
  const all = (query: string) =>
    searchSidebar(query, sidebarWorkspaces([ws, laptop], none), sidebarMachines([ws, laptop]), [ws, laptop], botGroups([{ ...ws, capabilities: parseCapabilities({ botDefinitions: true }) }], lists));

  it('keeps everything while the field is empty', () => {
    const found = all('  ');
    expect(found.searching).toBe(false);
    expect(found.workspaces.map((w) => w.name)).toEqual(['shop', 'docs', 'shop']);
    expect(found.noMatch).toBe(false);
  });

  it('a workspace whose name matches keeps all its sessions; otherwise only the sessions whose title does', () => {
    const shop = all('SHOP');
    expect(shop.searching).toBe(true);
    expect(shop.workspaces.map((w) => [w.name, w.rows.map((r) => r.session.title)])).toEqual([
      ['shop', ['Fix the form', 'Tidy']],
      ['shop', ['Shop on laptop']],
    ]);
    const tidy = all('tid');
    expect(tidy.workspaces.map((w) => [w.name, w.rows.map((r) => r.session.title)])).toEqual([['shop', ['Tidy']]]);
  });

  it('filters Other folders by title, machines by name or a session’s title, bots by name', () => {
    const loose = all('loose');
    expect(loose.other.map((r) => r.session.title)).toEqual(['Loose one']);
    expect(loose.machines.map((m) => m.name)).toEqual(['Workstation']);
    expect(all('laptop').machines.map((m) => m.name)).toEqual(['Laptop']);
    expect(all('changelog').bots.map((g) => g.bots.map((b) => b.name))).toEqual([['Changelog keeper']]);
    expect(all('loose').bots).toEqual([]);
  });

  it('says so when nothing matches', () => {
    const found = all('zzz');
    expect(found.noMatch).toBe(true);
    expect(found.workspaces).toEqual([]);
    expect(found.machines).toEqual([]);
  });
});

describe('placeSessions (remote_machines.rs place_sessions)', () => {
  it('lists an open session as its tab, others under the deepest folder holding theirs, the rest elsewhere', () => {
    const placed = placeSessions(
      [
        { id: 'a', cwd: '/w/app/src' },
        { id: 'b', cwd: '/w/app' },
        { id: 'c', cwd: '/x' },
        { id: 'd' },
        { id: 'e', cwd: '/w/application' },
      ],
      ['b'],
      ['/w', '/w/app'],
    );
    expect(placed).toEqual([{ workspace: 1 }, 'tab', 'elsewhere', 'elsewhere', { workspace: 0 }]);
  });
});

describe('sidebarWorkspaces', () => {
  it('groups each machine’s sessions under their folders, the open tabs first, folders in the order first seen', () => {
    const tabs: TabsState = { tabs: [{ machineId: 'm1', sessionId: 's3', title: 'Tidy', cwd: '/home/me/shop' }], active: tabKey('m1', 's3') };
    const { workspaces, other } = sidebarWorkspaces([ws, laptop], tabs);
    expect(workspaces.map((w) => [w.machineName, w.name, w.rows.map((r) => r.session.id)])).toEqual([
      ['Workstation', 'shop', ['s3', 's1']],
      ['Workstation', 'docs', ['s2']],
      ['Laptop', 'shop', ['l1']],
    ]);
    const shop = workspaces[0];
    expect(shop.rows.map((r) => [r.tab, r.active])).toEqual([
      [true, true],
      [false, false],
    ]);
    expect(shop.active).toBe(true);
    expect(shop.activity).toEqual({ needsYou: 1, working: 0 });
    expect(workspaces[1].activity).toEqual({ needsYou: 0, working: 1 });
    // "Other folders": sessions whose server didn't say where they run.
    expect(other.map((r) => r.session.id)).toEqual(['s4']);
    expect(other[0].mark).toBe('failed');
  });

  it('keeps a tab whose session is no longer listed under its saved folder', () => {
    const tabs: TabsState = { tabs: [{ machineId: 'm2', sessionId: 'gone', title: 'Old', cwd: '/srv/api' }], active: null };
    const { workspaces } = sidebarWorkspaces([laptop], tabs);
    expect(workspaces.map((w) => [w.name, w.rows.map((r) => [r.session.id, r.session.title, r.mark])])).toEqual([
      ['shop', [['l1', 'Shop on laptop', 'idle']]],
      ['api', [['gone', 'Old', 'detached']]],
    ]);
  });

  it('lists the folders remembered for a machine even with no session and no tab', () => {
    const idle = machine('m1', 'Workstation', []);
    const { workspaces, other } = sidebarWorkspaces([idle], none, undefined, { m1: ['/home/x/webapp', '/'] });
    expect(workspaces.map((w) => [w.key, w.name, w.root, w.rows, w.active, w.activity])).toEqual([
      ['m1:/home/x/webapp', 'webapp', '/home/x/webapp', [], false, { needsYou: 0, working: 0 }],
      ['m1:/', '/', '/', [], false, { needsYou: 0, working: 0 }],
    ]);
    expect(other).toEqual([]);
    // Only that machine’s.
    expect(sidebarWorkspaces([laptop], none, undefined, { m1: ['/home/x/webapp'] }).workspaces.map((w) => w.root)).toEqual(['/home/me/shop']);
  });

  it('a remembered "/" takes no session of another folder; each still goes to its own folder', () => {
    const box = machine('m1', 'Workstation', [
      { id: 'h1', title: 'Happy', cwd: '/home/x/webapp', state: 'idle' },
      { id: 'h2', title: 'Deep', cwd: '/home/x/webapp/src', state: 'idle' },
      { id: 'r1', title: 'At root', cwd: '/', state: 'idle' },
    ]);
    const { workspaces } = sidebarWorkspaces([box], none, undefined, { m1: ['/', '/home/x/webapp'] });
    expect(workspaces.map((w) => [w.root, w.rows.map((r) => r.session.id)])).toEqual([
      ['/home/x/webapp', ['h1']],
      ['/home/x/webapp/src', ['h2']],
      ['/', ['r1']],
    ]);
  });

  it('groups live sessions and tabs as before when folders are remembered, the remembered ones after them', () => {
    const tabs: TabsState = { tabs: [{ machineId: 'm1', sessionId: 's3', title: 'Tidy', cwd: '/home/me/shop' }], active: tabKey('m1', 's3') };
    const before = sidebarWorkspaces([ws, laptop], tabs);
    const after = sidebarWorkspaces([ws, laptop], tabs, undefined, { m1: ['/home/me/docs/', '/old'], m2: ['/home/me/shop'] });
    expect(after.other).toEqual(before.other);
    expect(after.workspaces.filter((w) => w.rows.length)).toEqual(before.workspaces);
    expect(after.workspaces.map((w) => [w.machineName, w.root])).toEqual([
      ['Workstation', '/home/me/shop'],
      ['Workstation', '/home/me/docs'],
      ['Workstation', '/old'],
      ['Laptop', '/home/me/shop'],
    ]);
  });

  it('keeps the name given to a remembered workspace', () => {
    const idle = machine('m1', 'Workstation', []);
    const { workspaces } = sidebarWorkspaces([idle], none, { 'm1:/': 'Root' }, { m1: ['/'] });
    expect(workspaces.map((w) => w.name)).toEqual(['Root']);
  });

  it('tells folders of the same name on one machine apart with their parent, leaving keys and given names alone', () => {
    const names = (roots: string[], given?: Record<string, string>) =>
      sidebarWorkspaces([machine('m1', 'Workstation', []), laptop], none, given, { m1: roots }).workspaces.map((w) => [w.key, w.name]);
    expect(names(['/home/me/shop', '/srv/shop', '/home/me/docs'])).toEqual([
      ['m1:/home/me/shop', 'me/shop'],
      ['m1:/srv/shop', 'srv/shop'],
      ['m1:/home/me/docs', 'docs'],
      ['m2:/home/me/shop', 'shop'],
    ]);
    expect(names(['/home/me/shop', '/srv/shop'], { 'm1:/srv/shop': 'Store' }).slice(0, 2)).toEqual([
      ['m1:/home/me/shop', 'me/shop'],
      ['m1:/srv/shop', 'Store'],
    ]);
    // The same parent too: as many folders up as it takes.
    expect(names(['/a/x/shop', '/b/x/shop', '/shop']).slice(0, 3).map(([, name]) => name)).toEqual(['a/x/shop', 'b/x/shop', 'shop']);
  });

  it('marks the sessions of a machine that is not connected as detached', () => {
    const off = machine('m3', 'Old desk', [{ id: 'o1', title: 'Was working', cwd: '/d', state: 'working' }], { state: 'unreachable' });
    const { workspaces } = sidebarWorkspaces([off], none);
    expect(workspaces[0].rows[0].mark).toBe('detached');
    expect(workspaces[0].activity).toEqual({ needsYou: 0, working: 0 });
  });
});

describe('sessionTitle', () => {
  it('is the title, else the folder’s name, else “Untitled session”', () => {
    expect(sessionTitle({ title: ' Fix ', cwd: '/home/me/shop' })).toBe('Fix');
    expect(sessionTitle({ title: ' ', cwd: '/home/me/shop/' })).toBe('shop');
    expect(sessionTitle({ title: '' })).toBe('Untitled session');
  });
});

describe('sessionMark', () => {
  it('follows the server’s activity while connected', () => {
    expect(sessionMark('connected', { id: 'x', title: '', state: 'working' })).toBe('working');
    expect(sessionMark('connected', { id: 'x', title: '', state: 'waiting' })).toBe('needs');
    expect(sessionMark('connected', { id: 'x', title: '', state: 'error' })).toBe('failed');
    expect(sessionMark('connected', { id: 'x', title: '', state: 'idle' })).toBe('idle');
    expect(sessionMark('connected', undefined)).toBe('detached');
    expect(sessionMark('refused', { id: 'x', title: '', state: 'working' })).toBe('detached');
  });

  it('shows the moon for a session its server says is asleep (relay.rs `hibernated`), once the entry carries it', () => {
    expect(sessionMark('connected', { id: 'x', title: '', state: 'idle', hibernated: true } as never)).toBe('detached');
    expect(sessionMark('connected', { id: 'x', title: '', state: 'idle', hibernated: false } as never)).toBe('idle');
  });
});

describe('sidebarMachines', () => {
  it('lists each machine with its connection, session count, host and the tools its server offers', () => {
    const host = machine('m1', 'Workstation', ws.sessions, {
      capabilities: parseCapabilities({ files: true, exec: true, terminalSessions: true, engram: false, botDefinitions: true, host: true }),
      unreachable: [{ name: 'VPS', reason: 'Reached over SSH; this phone connects over the tailnet only.' }],
    });
    const viaHost = machine('m2', 'Laptop', laptop.sessions, { via: 'Workstation', machine: { id: 'm2', name: 'Laptop', host: 'laptop', port: 47471, via: 'm1' } });
    const off = machine('m3', 'Old desk', [], { state: 'unreachable', reason: 'timed out', capabilities: parseCapabilities({ files: true }) });
    const list = sidebarMachines([host, viaHost, off]);
    expect(list.map((m) => [m.name, m.state, m.count, m.via, m.tools])).toEqual([
      ['Workstation', 'connected', 4, null, ['terminal', 'files', 'git', 'bots']],
      ['Laptop', 'connected', 1, 'Workstation', []],
      ['Old desk', 'unreachable', 0, null, []],
    ]);
    expect(list[0].unreachable).toEqual([{ name: 'VPS', reason: 'Reached over SSH; this phone connects over the tailnet only.' }]);
    expect(list[0].address).toBe('m1.ts.net:47471');
    expect(list[2].reason).toBe('timed out');
  });
});

describe('botGroups', () => {
  it('lists the bots of each connected machine that offers them, with what is still being read', () => {
    const caps = parseCapabilities({ botDefinitions: true });
    const one = machine('m1', 'Workstation', [], { capabilities: caps });
    const two = machine('m2', 'Laptop', [], { capabilities: caps });
    const plain = machine('m3', 'Plain', []);
    const off = machine('m4', 'Off', [], { capabilities: caps, state: 'unreachable' });
    const groups = botGroups([one, two, plain, off], {
      m1: { bots: [{ id: 'b1', name: 'Changelog', cwd: '/home/me/shop', instructions: '' }] },
      m2: { error: 'refused' },
    });
    expect(groups.map((g) => [g.machineName, g.state, g.bots.map((b) => b.name), g.error])).toEqual([
      ['Workstation', 'ready', ['Changelog'], null],
      ['Laptop', 'error', [], 'refused'],
    ]);
    expect(botGroups([one], {})[0].state).toBe('loading');
  });
});
