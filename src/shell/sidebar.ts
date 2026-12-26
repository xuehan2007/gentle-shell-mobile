import { t, type TextKey } from '../i18n';
import { formatAddress } from '../machines/address';
import type { MachineView } from '../machines/fleet';
import type { Unreachable } from '../machines/importHost';
import type { Capability } from '../relay/capabilities';
import type { ConnectionState } from '../relay/client';
import type { SessionEntry } from '../relay/protocol';
import type { Bot } from '../relay/tools';
import { keyOf, tabKey, type TabsState } from '../state/tabs';
import type { Remembered } from '../state/workspaces';

export type SessionMark = 'working' | 'needs' | 'failed' | 'detached' | 'idle';

/** A session's state as its machine lists it: working, waiting for you, stopped failing, idle. */
export function sessionMark(machineState: ConnectionState | undefined, entry: (SessionEntry & { hibernated?: boolean }) | undefined): SessionMark {
  if (machineState !== 'connected' || !entry || entry.hibernated === true) return 'detached';
  switch (entry.state) {
    case 'working':
      return 'working';
    case 'waiting':
      return 'needs';
    case 'error':
      return 'failed';
    default:
      return 'idle';
  }
}

/** A folder without its trailing separators ("/" stays "/"). */
export function normalizeFolder(path: string): string {
  const trimmed = path.trim();
  return trimmed.replace(/[\\/]+$/, '') || (trimmed ? trimmed[0] : '');
}

export function within(path: string, root: string): boolean {
  const p = normalizeFolder(path);
  const r = normalizeFolder(root);
  if (!p || !r) return false;
  if (p === r) return true;
  return p.startsWith(r.endsWith('/') ? r : `${r}/`);
}

export type Placement = 'tab' | 'elsewhere' | { workspace: number };

/**
 * The tab when an open one holds the session, else the deepest root holding its folder (the first
 * of equal ones), else elsewhere (no root holds it, or no folder known).
 */
export function placeSessions(sessions: { id: string; cwd?: string }[], open: readonly string[], roots: readonly string[]): Placement[] {
  return sessions.map(({ id, cwd }) => {
    if (open.includes(id)) return 'tab';
    if (!cwd) return 'elsewhere';
    let best = -1;
    for (let i = 0; i < roots.length; i++) {
      if (!within(cwd, roots[i])) continue;
      if (best < 0 || normalizeFolder(roots[i]).length > normalizeFolder(roots[best]).length) best = i;
    }
    return best < 0 ? 'elsewhere' : { workspace: best };
  });
}

export interface SessionRowData {
  key: string;
  machineId: string;
  machineName: string;
  session: SessionEntry;
  mark: SessionMark;
  tab: boolean;
  active: boolean;
}

export interface WorkspaceData {
  key: string;
  machineId: string;
  machineName: string;
  root: string;
  name: string;
  rows: SessionRowData[];
  activity: { needsYou: number; working: number };
  /** It holds the tab on screen. */
  active: boolean;
}

export interface Workspaces {
  workspaces: WorkspaceData[];
  /** "Other folders": sessions no workspace holds. */
  other: SessionRowData[];
}

export function folderName(path: string): string {
  const parts = normalizeFolder(path).split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

/** A session's title, else its folder's name. */
export function sessionTitle({ title, cwd }: Pick<SessionEntry, 'title' | 'cwd'>): string {
  return title.trim() || (cwd ? folderName(cwd) : '') || t('native.session.untitled');
}

/** Each folder's name; folders that share one get as many parents before it as tell them apart. */
function distinctNames(roots: readonly string[]): string[] {
  const parts = roots.map((root) => root.split(/[\\/]/).filter(Boolean));
  const tail = (i: number, depth: number) => parts[i].slice(-depth).join('/');
  return roots.map((root, i) => {
    let depth = 1;
    while (depth < parts[i].length && roots.some((_, j) => j !== i && tail(j, depth) === tail(i, depth))) depth++;
    return tail(i, depth) || folderName(root);
  });
}

/**
 * `names`: the names given to workspaces in the palette, by key (state/layout.ts); the folder's
 * name otherwise (`distinctNames`).
 */
export function sidebarWorkspaces(machines: readonly MachineView[], tabs: TabsState, names?: Readonly<Record<string, string>>, remembered?: Remembered): Workspaces {
  const workspaces: WorkspaceData[] = [];
  const other: SessionRowData[] = [];
  for (const view of machines) {
    const { machine, state, sessions } = view;
    const row = (session: SessionEntry, tab: boolean): SessionRowData => {
      const key = tabKey(machine.id, session.id);
      return { key, machineId: machine.id, machineName: machine.name, session, mark: sessionMark(state, sessions.find((s) => s.id === session.id)), tab, active: tab && tabs.active === key };
    };
    const myTabs = tabs.tabs.filter((t) => t.machineId === machine.id);
    // The folders, in the order first seen: the listed sessions', then the open tabs' the list lacks.
    const roots: string[] = [];
    const addRoot = (cwd: string | undefined) => {
      const folder = cwd ? normalizeFolder(cwd) : '';
      if (folder && !roots.includes(folder)) roots.push(folder);
    };
    sessions.forEach((s) => addRoot(s.cwd));
    myTabs.forEach((t) => addRoot(sessions.find((s) => s.id === t.sessionId)?.cwd ?? t.cwd));
    // Then the remembered ones, most recent first: they stay with nothing in them.
    const kept = new Set<string>();
    for (const folder of remembered?.[machine.id] ?? []) {
      addRoot(folder);
      kept.add(normalizeFolder(folder));
    }
    const groups: SessionRowData[][] = roots.map(() => []);
    // The open tabs first, in the strip's order.
    for (const t of myTabs) {
      const listed = sessions.find((s) => s.id === t.sessionId);
      const entry: SessionEntry = listed ?? { id: t.sessionId, title: t.title, cwd: t.cwd };
      const [placed] = placeSessions([{ id: entry.id, cwd: entry.cwd }], [], roots);
      if (placed === 'elsewhere' || placed === 'tab') other.push(row(entry, true));
      else groups[placed.workspace].push(row(entry, true));
    }
    // Then the sessions no tab holds, in the server's order.
    const open = myTabs.map((t) => t.sessionId);
    placeSessions(sessions, open, roots).forEach((placed, i) => {
      if (placed === 'tab') return;
      if (placed === 'elsewhere') other.push(row(sessions[i], false));
      else groups[placed.workspace].push(row(sessions[i], false));
    });
    const listed = roots.map((root, i) => ({ root, rows: groups[i] })).filter(({ root, rows }) => rows.length || kept.has(root));
    const folderNames = distinctNames(listed.map(({ root }) => root));
    listed.forEach(({ root, rows }, i) => {
      const key = `${machine.id}:${root}`;
      workspaces.push({
        key,
        machineId: machine.id,
        machineName: machine.name,
        root,
        name: names?.[key] || folderNames[i],
        rows,
        activity: {
          needsYou: rows.filter((r) => r.mark === 'needs').length,
          working: rows.filter((r) => r.mark === 'working').length,
        },
        active: rows.some((r) => r.active),
      });
    });
  }
  return { workspaces, other };
}

/**
 * The workspace's newest session that no tab shows (its machine's `since`, the first of equal
 * ones), or null when every one is open.
 */
export function lastUnopened(workspace: WorkspaceData): SessionRowData | null {
  let best: SessionRowData | null = null;
  for (const row of workspace.rows) {
    if (row.tab) continue;
    if (!best || (row.session.since ?? 0) > (best.session.since ?? 0)) best = row;
  }
  return best;
}

export type MachineTool = 'terminal' | 'files' | 'git' | 'bots' | 'memory';

/** Each tool, the capability its server must offer (`hello`), and its name. */
const tool = (tool: MachineTool, needs: Capability, key: TextKey) => ({
  tool,
  needs,
  /** Read when drawn: the active language's name. */
  get label() {
    return t(key);
  },
});

export const MACHINE_TOOLS: readonly { tool: MachineTool; needs: Capability; readonly label: string }[] = [
  tool('terminal', 'terminalSessions', 'workspace.pane_kind.terminal'),
  tool('files', 'files', 'palette.commands.files'),
  tool('git', 'exec', 'palette.commands.git'),
  tool('bots', 'botDefinitions', 'bots.title'),
  tool('memory', 'engram', 'palette.commands.memory'),
];

const CONNECTION_KEYS = {
  connecting: 'settings.remote.machines.connecting',
  connected: 'settings.remote.machines.connected',
  unreachable: 'settings.remote.machines.unreachable',
  refused: 'settings.remote.machines.refused',
  closed: 'native.machines.closed',
} as const satisfies Record<ConnectionState, TextKey>;

/** en.json `settings.remote.machines.*`: a connection's word, in the active language when read. */
export const CONNECTION_WORDS: Readonly<Record<ConnectionState, string>> = Object.defineProperties(
  {} as Record<ConnectionState, string>,
  Object.fromEntries(Object.entries(CONNECTION_KEYS).map(([state, key]) => [state, { enumerable: true, get: () => t(key) }])),
);

export interface MachineData {
  id: string;
  name: string;
  address: string;
  state: ConnectionState;
  /** Why it isn't connected, when its last connection said. */
  reason: string | null;
  count: number;
  via: string | null;
  unreachable: Unreachable[];
  /** The tools its server offers while connected. */
  tools: MachineTool[];
}

export function sidebarMachines(machines: readonly MachineView[]): MachineData[] {
  return machines.map((view) => ({
    id: view.machine.id,
    name: view.machine.name,
    address: formatAddress(view.machine),
    state: view.state,
    reason: view.state === 'connected' ? null : view.reason,
    count: view.sessions.length,
    via: view.via,
    unreachable: view.unreachable,
    tools: view.state === 'connected' ? MACHINE_TOOLS.filter((t) => view.capabilities[t.needs]).map((t) => t.tool) : [],
  }));
}

/** What reading a machine's bots gave: its list, or why not. */
export type BotList = { bots: Bot[] } | { error: string };

export interface BotGroup {
  machineId: string;
  machineName: string;
  state: 'loading' | 'ready' | 'error';
  bots: Bot[];
  error: string | null;
}

/** "Bots · <machine>": each connected machine whose server offers bots, with what was read. */
export function botGroups(machines: readonly MachineView[], lists: Readonly<Record<string, BotList | undefined>>): BotGroup[] {
  return machines
    .filter((m) => m.state === 'connected' && m.capabilities.botDefinitions)
    .map((m) => {
      const list = lists[m.machine.id];
      const base = { machineId: m.machine.id, machineName: m.machine.name };
      if (!list) return { ...base, state: 'loading' as const, bots: [], error: null };
      if ('error' in list) return { ...base, state: 'error' as const, bots: [], error: list.error };
      return { ...base, state: 'ready' as const, bots: list.bots, error: null };
    });
}

export interface SidebarFound extends Workspaces {
  /** Something is typed: every listed group opens. */
  searching: boolean;
  machines: MachineData[];
  bots: BotGroup[];
  noMatch: boolean;
}

/** The sidebar's search field, case-insensitive, a plain substring as the desktop's. */
export function searchSidebar(query: string, lists: Workspaces, machineRows: MachineData[], machines: readonly MachineView[], bots: BotGroup[]): SidebarFound {
  const needle = query.trim().toLowerCase();
  if (!needle) return { ...lists, searching: false, machines: machineRows, bots, noMatch: false };
  const found = (text: string) => text.toLowerCase().includes(needle);
  const workspaces = lists.workspaces
    .map((w) => (found(w.name) ? w : { ...w, rows: w.rows.filter((r) => found(sessionTitle(r.session))) }))
    .filter((w) => w.rows.length > 0);
  const other = lists.other.filter((r) => found(sessionTitle(r.session)));
  const listedMachines = machineRows.filter((m) => found(m.name) || machines.find((v) => v.machine.id === m.id)?.sessions.some((s) => found(s.title)));
  const listedBots = bots.map((g) => ({ ...g, bots: g.bots.filter((b) => found(b.name)) })).filter((g) => g.bots.length > 0);
  const noMatch = !workspaces.length && !other.length && !listedMachines.length && !listedBots.length;
  return { workspaces, other, searching: true, machines: listedMachines, bots: listedBots, noMatch };
}

/** The tab key of the shown session, if it is one of `machines`. */
export function activeTab(tabs: TabsState) {
  return tabs.tabs.find((t) => keyOf(t) === tabs.active) ?? null;
}
