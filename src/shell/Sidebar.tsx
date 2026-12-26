import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { useT } from '../i18n';
import { listBots } from '../relay/bots';
import type { Bot } from '../relay/tools';
import { useFleet, useFleetSnapshot } from '../state/FleetContext';
import { useTabsSnapshot } from '../state/TabsContext';
import { colors, field, space, touch, type } from '../theme';
import { SectionLabel, styles as common } from '../ui/common';
import { Ico, type IcoName } from '../ui/Lucide';
import { Appear, Spinner } from '../ui/motion';
import {
  botGroups,
  CONNECTION_WORDS,
  lastUnopened,
  MACHINE_TOOLS,
  searchSidebar,
  sessionTitle,
  sidebarMachines,
  sidebarWorkspaces,
  type BotList,
  type MachineData,
  type MachineTool,
  type SessionRowData,
  type WorkspaceData,
} from './sidebar';
import { MachineAddMenu, TOOL_ICON, WorkspaceAddMenu } from './SidebarMenus';
import { RowMark } from './StateMark';
import { themed, useTheme } from '../theme/store';
import { useRememberedHere } from '../state/workspaces';
import { useWorkspaceNamesHere } from './workspaceNames';
import { deletable } from './WorkspaceMenu';
import { WorkspaceRowMenu } from './WorkspaceRowMenu';

const ROW = touch;
const INDENT = 22;

export interface SidebarProps {
  top: number;
  /** A machine to show unfolded (the palette's machine rows). */
  focusMachine?: string | null;
  onOpenSession(row: SessionRowData): void;
  onCloseTab(key: string): void;
  onNewSession(machineId?: string): void;
  /** A new agent session in `cwd` on that machine (a workspace's "New agent"). */
  onNewIn(machineId: string, cwd: string): void;
  onTerminalIn(machineId: string, cwd: string): void;
  /** The Workspaces header's folder-plus: the workspace switcher. */
  onWorkspaces(): void;
  /** A workspace's Delete (its row's long press); none: no menu. */
  onDeleteWorkspace?(workspace: WorkspaceData): void;
  onTool(machineId: string, tool: MachineTool): void;
  onAddMachine(): void;
  onRename(machineId: string): void;
  onRemove(machineId: string): void;
  onBot(machineId: string, botId: string): void;
  onNewBot(machineId: string): void;
  /** Docked in a wide window's card: no ground of its own (the card's panel shows), the tabs' menu on a long press and the foot. */
  docked?: {
    onTabMenu(key: string): void;
    onAgent(): void;
    /** The shown machine's terminal; null when no machine opens one. */
    onTerminal: (() => void) | null;
    /** The window's bottom inset the foot keeps clear of. */
    bottom: number;
    /** Vertical tabs: the open tabs list here (false with horizontal tabs, the strip's). */
    tabs: boolean;
    /** The toggle to the compact rail, left of the search; null: none (horizontal tabs). */
    onCompact: (() => void) | null;
  };
}

export function Sidebar(props: SidebarProps) {
  useTheme();
  const t = useT();
  const fleet = useFleet();
  const { machines } = useFleetSnapshot();
  const tabs = useTabsSnapshot();
  const listTabs = props.docked?.tabs ?? true;
  const names = useWorkspaceNamesHere();
  const remembered = useRememberedHere();
  const { workspaces, other, whole } = useMemo(() => {
    const lists = sidebarWorkspaces(machines, tabs, names, remembered);
    if (listTabs) return { ...lists, whole: lists.workspaces };
    // Horizontal tabs: the strip lists the open tabs; the sessions no tab holds stay.
    return { workspaces: lists.workspaces.map((w) => ({ ...w, rows: w.rows.filter((r) => !r.tab) })), other: lists.other.filter((r) => !r.tab), whole: lists.workspaces };
  }, [machines, tabs, listTabs, names, remembered]);
  /** A listed workspace with all its rows (its tabs too, with horizontal tabs), for its Delete. */
  const wholeOf = (w: WorkspaceData) => whole.find((x) => x.key === w.key) ?? w;
  // The rows carry their words in the active language: a new language makes them again.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const machineRows = useMemo(() => sidebarMachines(machines), [machines, t]);
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  const [openMachines, setOpenMachines] = useState<Set<string>>(() => new Set(props.focusMachine ? [props.focusMachine] : []));
  // A machine asked for while the sidebar already shows (docked: the workspace menu's or the
  // palette's machine) unfolds too.
  const focused = useRef(props.focusMachine ?? null);
  if ((props.focusMachine ?? null) !== focused.current) {
    focused.current = props.focusMachine ?? null;
    if (props.focusMachine && !openMachines.has(props.focusMachine)) setOpenMachines(new Set([...openMachines, props.focusMachine]));
  }
  const [lists, setLists] = useState<Record<string, BotList | undefined>>({});
  const groups = useMemo(() => botGroups(machines, lists), [machines, lists]);
  const several = machines.length > 1;
  const [query, setQuery] = useState('');
  // The "+" menu that shows, and what the last of its actions had to say ("no past session to continue").
  const [menu, setMenu] = useState<{ kind: 'workspace' | 'row'; workspace: WorkspaceData } | { kind: 'machine'; machine: MachineData } | null>(null);
  const [notice, setNotice] = useState('');
  const found = useMemo(() => searchSidebar(query, { workspaces, other }, machineRows, machines, groups), [query, workspaces, other, machineRows, machines, groups]);

  // Each machine's bots, read once the drawer shows them.
  const waiting = groups.filter((g) => g.state === 'loading').map((g) => g.machineId).join(',');
  useEffect(() => {
    if (!waiting) return;
    let live = true;
    for (const id of waiting.split(',')) {
      const client = fleet.client(id);
      if (!client) continue;
      listBots(client).then(
        (bots: Bot[]) => live && setLists((l) => ({ ...l, [id]: { bots } })),
        (e: unknown) => live && setLists((l) => ({ ...l, [id]: { error: e instanceof Error ? e.message : String(e) } })),
      );
    }
    return () => {
      live = false;
    };
  }, [fleet, waiting]);

  const toggle = (set: Set<string>, key: string) => {
    const next = new Set(set);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  };

  const docked = props.docked;
  /** Whether `machineId` opens a terminal now (`terminal_*`). */
  const canTerminal = (machineId: string) => machines.some((v) => v.machine.id === machineId && v.state === 'connected' && v.capabilities.terminalSessions);
  const act = (run: () => void) => () => {
    setMenu(null);
    setNotice('');
    run();
  };
  const continueIn = (w: WorkspaceData) => {
    const row = lastUnopened(w);
    if (row) props.onOpenSession(row);
    else setNotice(t('workspace.continue_last_session.none'));
  };
  return (
    <View style={[common.screen, docked && styles.cardBody, { paddingTop: props.top }]}>
      <View testID="sidebar-search-row" style={styles.searchRow}>
        {docked?.onCompact ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('workspace.sidebar.compact')}
            onPress={docked.onCompact}
            hitSlop={5}
            style={({ pressed }) => [styles.compact, pressed && styles.pressed]}
          >
            <Ico name="panel-left-close" color={colors.muted} size={16} />
          </Pressable>
        ) : null}
      <View style={styles.search}>
        <Ico name="search" color={colors.faint} size={14} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t('workspace.tabs.search_placeholder')}
          accessibilityLabel={t('workspace.tabs.search_placeholder')}
          autoCapitalize="none"
          autoCorrect={false}
          placeholderTextColor={colors.faint}
          selectionColor={colors.accent}
          style={styles.searchInput}
        />
      </View>
      </View>
      <ScrollView contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled">
        {notice ? (
          <View accessible accessibilityRole="alert" accessibilityLabel={notice} style={styles.notice}>
            <Text style={styles.noticeText}>{notice}</Text>
          </View>
        ) : null}
        {found.noMatch ? <Quiet text={t('workspace.sidebar.no_match')} indent={0} /> : null}
        <SectionHead label={t('workspace.sidebar.workspaces')} action={{ icon: 'folder-plus', label: t('workspace.menu.new_workspace'), onPress: props.onWorkspaces }} />
        {!found.searching && workspaces.length === 0 && other.length === 0 ? <Quiet text={t('workspace.sidebar.no_sessions')} indent={0} /> : null}
        {found.workspaces.map((w) => (
          <Workspace
            key={w.key}
            workspace={w}
            several={several}
            open={found.searching || !folded.has(w.key)}
            onToggle={() => setFolded((f) => toggle(f, w.key))}
            onAdd={() => setMenu({ kind: 'workspace', workspace: w })}
            onMenu={props.onDeleteWorkspace ? () => setMenu({ kind: 'row', workspace: w }) : undefined}
            onOpenSession={props.onOpenSession}
            onCloseTab={props.onCloseTab}
            onTabMenu={docked?.onTabMenu}
          />
        ))}
        {found.other.length ? (
          <View>
            <View style={styles.otherHead} accessible accessibilityLabel={t('workspace.sidebar.other_folders')}>
              <Ico name="folder" color={colors.muted} size={12} />
              <Text style={styles.otherText}>{t('workspace.sidebar.other_folders')}</Text>
            </View>
            <Guide>
              {found.other.map((row) => (
                <SessionRow key={row.key} row={row} machine={several ? row.machineName : null} onOpen={props.onOpenSession} onCloseTab={props.onCloseTab} onTabMenu={docked?.onTabMenu} />
              ))}
            </Guide>
          </View>
        ) : null}

        <SectionHead label={t('workspace.machines.section')} action={{ icon: 'plus', label: t('workspace.machines.add'), onPress: props.onAddMachine }} />
        {machineRows.length === 0 ? <Quiet text={t('native.machines.none')} indent={0} /> : null}
        {found.machines.map((m) => (
          <MachineGroup
            key={m.id}
            machine={m}
            open={openMachines.has(m.id)}
            onToggle={() => setOpenMachines((s) => toggle(s, m.id))}
            onAdd={() => setMenu({ kind: 'machine', machine: m })}
            onTool={(tool) => props.onTool(m.id, tool)}
            onRename={() => props.onRename(m.id)}
            onRemove={() => props.onRemove(m.id)}
          />
        ))}

        {found.bots.map((g) => (
          <View key={g.machineId}>
            <SectionHead label={t('bots.on_machine', g.machineName)} action={{ icon: 'plus', label: t('bots.new'), onPress: () => props.onNewBot(g.machineId) }} />
            {g.state === 'loading' ? (
              <View style={styles.quiet}>
                <Spinner color={colors.muted} size={11} />
                <Text style={styles.quietText}>{t('files.tree.loading')}</Text>
              </View>
            ) : g.state === 'error' ? (
              <Quiet text={t('native.bots.list_failed', { error: String(g.error) })} indent={0} />
            ) : g.bots.length === 0 ? (
              <Quiet text={t('bots.empty')} indent={0} />
            ) : (
              g.bots.map((bot) => (
                <Row key={bot.id} label={bot.name} onPress={() => props.onBot(g.machineId, bot.id)} indent={8}>
                  <Ico name="bot" color={colors.muted} size={12} />
                  <Text style={styles.rowText} numberOfLines={1}>
                    {bot.name}
                  </Text>
                  <Text style={styles.meta} numberOfLines={1}>
                    {bot.cwd.split('/').filter(Boolean).pop() ?? ''}
                  </Text>
                </Row>
              ))
            )}
          </View>
        ))}
      </ScrollView>
      {docked ? (
        <View style={[styles.foot, { paddingBottom: space.gap + Math.max(0, docked.bottom - 6) }]}>
          <Tile icon="bot" label={t('workspace.pane_kind.agent')} hint={t('workspace.menu.new_agent_tab')} onPress={docked.onAgent} />
          <Tile icon="square-terminal" label={t('workspace.pane_kind.terminal')} hint={t('workspace.menu.new_terminal_tab')} onPress={docked.onTerminal} />
        </View>
      ) : null}
      {menu?.kind === 'workspace' ? (
        <WorkspaceAddMenu
          name={menu.workspace.name}
          onAgent={act(() => props.onNewIn(menu.workspace.machineId, menu.workspace.root))}
          onTerminal={canTerminal(menu.workspace.machineId) ? act(() => props.onTerminalIn(menu.workspace.machineId, menu.workspace.root)) : null}
          onContinue={act(() => continueIn(menu.workspace))}
          onClose={() => setMenu(null)}
        />
      ) : menu?.kind === 'row' && props.onDeleteWorkspace ? (
        <WorkspaceRowMenu
          name={menu.workspace.name}
          onDelete={deletable(wholeOf(menu.workspace), machines) ? act(() => props.onDeleteWorkspace!(wholeOf(menu.workspace))) : null}
          onClose={() => setMenu(null)}
        />
      ) : menu?.kind === 'machine' ? (
        <MachineAddMenu
          name={menu.machine.name}
          onTerminal={canTerminal(menu.machine.id) ? act(() => props.onTerminalIn(menu.machine.id, '~')) : null}
          onAgent={act(() => props.onNewSession(menu.machine.id))}
          // Then what the machine row unfolds to, but Terminal (a new one is the first item).
          tools={MACHINE_TOOLS.filter((tool) => tool.tool !== 'terminal' && menu.machine.tools.includes(tool.tool)).map((tool) => ({
            tool: tool.tool,
            label: tool.label,
            onPress: act(() => props.onTool(menu.machine.id, tool.tool)),
          }))}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </View>
  );
}

/**
 * The icon and its name on the surface; a tile with nothing to open is dimmed (the home's tiles
 * too: home/Home.tsx).
 */
export function Tile({ icon, label, hint, onPress }: { icon: IcoName; label: string; hint: string; onPress: (() => void) | null }) {
  useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={onPress ? undefined : { disabled: true }}
      disabled={!onPress}
      onPress={onPress ?? undefined}
      hitSlop={5}
      style={({ pressed }) => [styles.tile, pressed && styles.tilePressed, !onPress && styles.tileOff]}
    >
      <Ico name={icon} color={colors.muted} size={14} />
      <Text style={styles.tileText} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

function SectionHead({ label, action }: { label: string; action?: { icon: IcoName; label: string; onPress(): void } }) {
  useTheme();
  return (
    <View style={styles.sectionHead}>
      <SectionLabel>{label}</SectionLabel>
      {action ? (
        <Pressable accessibilityRole="button" accessibilityLabel={action.label} onPress={action.onPress} hitSlop={10} style={({ pressed }) => [styles.small, pressed && styles.pressed]}>
          <Ico name={action.icon} color={colors.muted} size={12} />
        </Pressable>
      ) : null}
    </View>
  );
}

function Quiet({ text, indent }: { text: string; indent: number }) {
  useTheme();
  return (
    <View style={[styles.quiet, { paddingLeft: 6 + indent }]}>
      <Text style={styles.quietText}>{text}</Text>
    </View>
  );
}

/** The indent guide, a tree's, under the group's chevron. */
function Guide({ children }: { children: ReactNode }) {
  useTheme();
  return <View style={styles.guide}>{children}</View>;
}

function Row({
  label,
  onPress,
  onLongPress,
  indent,
  raised,
  marker,
  testID,
  children,
}: {
  label: string;
  onPress(): void;
  onLongPress?(): void;
  indent: number;
  raised?: boolean;
  marker?: boolean;
  testID?: string;
  children: ReactNode;
}) {
  useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={raised ? { selected: true } : undefined}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [styles.row, { paddingLeft: 6 + indent }, raised && styles.raised, pressed && !raised && styles.pressed]}
    >
      {marker ? <View style={styles.marker} /> : null}
      {children}
    </Pressable>
  );
}

function Workspace({
  workspace: w,
  several,
  open,
  onToggle,
  onAdd,
  onMenu,
  onOpenSession,
  onCloseTab,
  onTabMenu,
}: {
  workspace: WorkspaceData;
  /** Its long press: the row's menu (Delete). */
  onMenu?(): void;
  several: boolean;
  open: boolean;
  onToggle(): void;
  onAdd(): void;
  onOpenSession(row: SessionRowData): void;
  onCloseTab(key: string): void;
  onTabMenu?(key: string): void;
}) {
  useTheme();
  const t = useT();
  const dot = w.activity.needsYou ? colors.warning : w.activity.working ? colors.accent : null;
  return (
    <View>
      <View style={[styles.machineLine, w.active && !open && styles.raised]}>
        <Pressable
          testID="workspace-row"
          accessibilityRole="button"
          accessibilityLabel={w.name}
          accessibilityState={{ expanded: open }}
          accessibilityHint={t('workspace.sidebar.toggle_tabs', w.name)}
          onPress={onToggle}
          onLongPress={onMenu}
          style={({ pressed }) => [styles.row, styles.spaceRow, pressed && styles.pressed]}
        >
          <View style={styles.chevron}>
            <Ico name={open ? 'chevron-down' : 'chevron-right'} color={colors.faint} size={12} />
          </View>
          <Ico name="folder" color={w.active ? colors.fg : colors.muted} size={14} />
          <Text style={[styles.spaceName, w.active && { color: colors.fg }]} numberOfLines={1}>
            {w.name}
          </Text>
          {several ? (
            <Text style={styles.machineName} numberOfLines={1}>
              {w.machineName}
            </Text>
          ) : null}
          {dot ? <View style={[styles.dot, { backgroundColor: dot }]} /> : null}
          <Text style={styles.count}>{w.rows.length}</Text>
        </Pressable>
        <Pressable
          testID={`workspace-plus-${w.name}`}
          accessibilityRole="button"
          accessibilityLabel={t('workspace.sidebar.new_agent_or_terminal')}
          accessibilityHint={w.name}
          onPress={onAdd}
          hitSlop={8}
          style={({ pressed }) => [styles.small, pressed && styles.pressed]}
        >
          <Ico name="plus" color={colors.muted} size={12} />
        </Pressable>
      </View>
      {open ? (
        <Guide>
          {w.rows.map((row) => (
            <SessionRow key={row.key} row={row} machine={null} onOpen={onOpenSession} onCloseTab={onCloseTab} onTabMenu={onTabMenu} />
          ))}
        </Guide>
      ) : null}
    </View>
  );
}

/**
 * For an open tab (its kind icon in its state's tone, the title, the status slot, close), for a
 * detached one (unlink icon, the title muted, the status slot).
 */
function SessionRow({
  row,
  machine,
  onOpen,
  onCloseTab,
  onTabMenu,
}: {
  row: SessionRowData;
  machine: string | null;
  onOpen(row: SessionRowData): void;
  onCloseTab(key: string): void;
  /** Docked: a long press on an open tab opens its menu, as the strip's. */
  onTabMenu?(key: string): void;
}) {
  useTheme();
  const t = useT();
  const title = sessionTitle(row.session);
  const tone = row.mark === 'needs' ? colors.warning : row.mark === 'working' ? colors.accent : row.mark === 'detached' ? colors.faint : row.active ? colors.fg : colors.muted;
  return (
    <Appear>
      <Row
        label={title}
        onPress={() => onOpen(row)}
        onLongPress={onTabMenu && row.tab ? () => onTabMenu(row.key) : undefined}
        testID={onTabMenu && row.tab ? `sidebar-tab-${row.key}` : undefined}
        indent={INDENT - 14}
        raised={row.active}
        marker={row.active}
      >
        <Ico name={row.tab ? 'message-square' : 'unlink'} color={row.tab ? tone : colors.muted} size={12} />
        <Text style={[styles.sessionTitle, (row.active || row.tab) && { color: row.active ? colors.fg : colors.muted }]} numberOfLines={1}>
          {title}
        </Text>
        {machine ? (
          <Text style={styles.machineName} numberOfLines={1}>
            {machine}
          </Text>
        ) : null}
        <RowMark mark={row.mark} />
        {row.tab ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t('native.tabs.close_named', { title })} onPress={() => onCloseTab(row.key)} hitSlop={8} style={styles.close}>
            <Ico name="x" color={colors.faint} size={12} />
          </Pressable>
        ) : null}
      </Row>
    </Appear>
  );
}

/** Icon, name, connection dot, session count, a new session. */
function MachineGroup({
  machine: m,
  open,
  onToggle,
  onAdd,
  onTool,
  onRename,
  onRemove,
}: {
  machine: MachineData;
  open: boolean;
  onToggle(): void;
  onAdd(): void;
  onTool(tool: MachineTool): void;
  onRename(): void;
  onRemove(): void;
}) {
  useTheme();
  const t = useT();
  const word = CONNECTION_WORDS[m.state];
  const sessions = t.n('native.machines.sessions', m.count);
  const dot = m.state === 'connected' ? colors.success : m.state === 'unreachable' ? colors.warning : colors.danger;
  return (
    <View>
      {/* The row and its "+" side by side: an accessible row would take a button inside it as part
          of itself on Android (one focus, one tap target), leaving the "+" unreachable. */}
      <View style={[styles.machineLine, open && styles.raised]}>
        <Pressable
          testID="machine-row"
          accessibilityRole="button"
          accessibilityLabel={`${m.name}, ${word}, ${sessions}`}
          accessibilityState={{ expanded: open }}
          onPress={onToggle}
          style={({ pressed }) => [styles.row, styles.machineRow, pressed && styles.pressed]}
        >
          <Ico name="server" color={colors.muted} size={12} />
          <Text style={styles.spaceName} numberOfLines={1}>
            {m.name}
          </Text>
          <View style={styles.slot}>{m.state === 'connecting' ? <Spinner color={colors.muted} size={10} /> : <View style={[styles.dot, { backgroundColor: dot }]} />}</View>
          <Text style={styles.count}>{m.count}</Text>
        </Pressable>
        {m.state === 'connected' ? (
          <Pressable
            testID={`machine-plus-${m.name}`}
            accessibilityRole="button"
            accessibilityLabel={t('workspace.machines.new_session')}
            accessibilityHint={m.name}
            onPress={onAdd}
            hitSlop={8}
            style={({ pressed }) => [styles.small, pressed && styles.pressed]}
          >
            <Ico name="plus" color={colors.muted} size={12} />
          </Pressable>
        ) : null}
      </View>
      {open ? (
        <Guide>
          <Quiet text={m.address} indent={INDENT - 14} />
          {m.via ? <Quiet text={t('native.machines.via', { host: m.via })} indent={INDENT - 14} /> : null}
          {m.reason ? <Quiet text={m.reason} indent={INDENT - 14} /> : null}
          {MACHINE_TOOLS.filter((tool) => m.tools.includes(tool.tool)).map((tool) => (
            <Row key={tool.tool} label={t('native.machines.tool_on', { tool: tool.label, name: m.name })} onPress={() => onTool(tool.tool)} indent={INDENT - 14}>
              <Ico name={TOOL_ICON[tool.tool]} color={colors.accent} size={12} />
              <Text style={styles.rowText}>{tool.label}</Text>
            </Row>
          ))}
          {m.unreachable.length ? (
            <View style={styles.unreachable}>
              <Text style={common.eyebrow}>{t('native.machines.unreachable_here')}</Text>
              {m.unreachable.map((u, i) => (
                <View key={`${u.name}-${i}`} accessible accessibilityLabel={`${u.name}: ${u.reason}`} style={styles.unreachableRow}>
                  <Text style={styles.rowText}>{u.name}</Text>
                  <Text style={styles.quietText}>{u.reason}</Text>
                </View>
              ))}
            </View>
          ) : null}
          <View style={styles.machineActions}>
            <Pressable accessibilityRole="button" accessibilityLabel={t('native.machines.rename_named', { name: m.name })} onPress={onRename} style={({ pressed }) => [styles.link, pressed && styles.pressed]}>
              <Text style={styles.linkText}>{t('settings.remote.machines.rename')}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={t('native.machines.remove_named', { name: m.name })} onPress={onRemove} style={({ pressed }) => [styles.link, pressed && styles.pressed]}>
              <Text style={styles.linkText}>{t('session.composer.remove')}</Text>
            </Pressable>
          </View>
        </Guide>
      ) : null}
    </View>
  );
}


const styles = themed(() => StyleSheet.create({
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: space.gap, paddingTop: space.gap, paddingBottom: 6 },
  search: { ...field(), flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6, height: 38 },
  // 34 square, rounded_md, muted.
  compact: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  searchInput: { flex: 1, color: colors.fg, fontSize: type.tab, paddingVertical: 0 },
  list: { paddingHorizontal: space.gap, paddingBottom: space.section, gap: 1 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.gap, paddingTop: space.inset, paddingBottom: 4, minHeight: 32 },
  small: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  pressed: { backgroundColor: colors.surfaceHover },
  raised: { backgroundColor: colors.raised },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: ROW, paddingRight: space.gap, borderRadius: 6 },
  spaceRow: { flex: 1, minWidth: 0, paddingLeft: 4, paddingRight: 6 },
  chevron: { width: 20, alignItems: 'center' },
  // Never `flex: 1`: its zero basis would give the machine beside it its whole width first.
  spaceName: { flexGrow: 1, flexShrink: 1, color: colors.muted, fontSize: type.body - 0.5, fontWeight: '500' },
  sessionTitle: { flexGrow: 1, flexShrink: 1, color: colors.muted, fontSize: type.body - 0.5 },
  rowText: { flex: 1, color: colors.muted, fontSize: type.body - 0.5 },
  meta: { maxWidth: 96, color: colors.faint, fontSize: type.meta, fontFamily: type.monoFamily },
  machineName: { flexShrink: 1000, minWidth: 0, maxWidth: 96, color: colors.faint, fontSize: type.meta, fontFamily: type.monoFamily },
  count: { color: colors.faint, fontSize: type.meta, fontFamily: type.monoFamily, minWidth: 12, textAlign: 'right' },
  dot: { width: 6, height: 6, borderRadius: 3 },
  slot: { width: 12, height: 12, alignItems: 'center', justifyContent: 'center' },
  marker: { position: 'absolute', left: 0, top: 12, bottom: 12, width: 2, borderRadius: 1, backgroundColor: colors.petal },
  guide: { marginLeft: 10, paddingLeft: 4, borderLeftWidth: 1, borderLeftColor: colors.border, gap: 1 },
  quiet: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32, paddingHorizontal: 6 },
  quietText: { color: colors.faint, fontSize: type.tab - 0.5 },
  // A notice the desktop pushes as a notification ("no past session to continue").
  notice: { marginTop: space.gap, padding: space.gap, borderRadius: 6, backgroundColor: colors.surface },
  noticeText: { color: colors.muted, fontSize: type.tab - 0.5 },
  otherHead: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: ROW, paddingLeft: 8 },
  otherText: { color: colors.muted, fontSize: type.body - 0.5, fontWeight: '500' },
  close: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center', borderRadius: 5 },
  unreachable: { gap: 6, paddingHorizontal: 6, paddingVertical: space.gap },
  unreachableRow: { gap: 2 },
  machineLine: { flexDirection: 'row', alignItems: 'center', borderRadius: 6, paddingRight: space.gap },
  machineRow: { flex: 1, minWidth: 0, paddingLeft: 8, paddingRight: 6 },
  machineActions: { flexDirection: 'row', gap: space.gap, paddingHorizontal: 2, paddingVertical: 4 },
  link: { minHeight: 36, paddingHorizontal: space.gap, justifyContent: 'center', borderRadius: 6 },
  linkText: { color: colors.muted, fontSize: type.tab },
  // Docked in its card: the card's panel shows through.
  cardBody: { backgroundColor: 'transparent' },
  foot: { flexDirection: 'row', gap: 6, paddingHorizontal: space.gap, paddingTop: space.gap },
  tile: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 34, paddingHorizontal: space.gap, borderRadius: 8, backgroundColor: colors.surface },
  tilePressed: { backgroundColor: colors.surfaceHover },
  tileOff: { opacity: 0.45 },
  tileText: { flexShrink: 1, color: colors.muted, fontSize: type.tab },
}));
