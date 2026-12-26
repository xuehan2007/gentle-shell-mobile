import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useT } from '../i18n';
import { useFleetSnapshot } from '../state/FleetContext';
import { useTabsSnapshot } from '../state/TabsContext';
import { useRememberedHere } from '../state/workspaces';
import { alpha, colors, type } from '../theme';
import { themed, useTheme } from '../theme/store';
import { Ico } from '../ui/Lucide';
import { initials, markHue } from './mark';
import { lastUnopened, sessionTitle, sidebarWorkspaces, type SessionRowData, type WorkspaceData } from './sidebar';
import { WorkspaceAddMenu } from './SidebarMenus';
import { deletable } from './WorkspaceMenu';
import { useWorkspaceNamesHere } from './workspaceNames';
import { WorkspaceRowMenu } from './WorkspaceRowMenu';

const TILE = 28;
const SESSION_HEIGHT = 24;
const GROUP_GAP = 6;
const RAIL_INSET = 2;

export interface CompactSidebarProps {
  onExpand(): void;
  onSwitch(workspace: WorkspaceData): void;
  onOpen(row: SessionRowData): void;
  onTabMenu(key: string): void;
  onNewIn(machineId: string, cwd: string): void;
  onTerminalIn(machineId: string, cwd: string): void;
  onNotice(text: string): void;
  onNewWorkspace(): void;
  onDeleteWorkspace?(workspace: WorkspaceData): void;
}

function tone(row: SessionRowData): string {
  if (row.mark === 'needs') return colors.warning;
  if (row.mark === 'working') return colors.accent;
  if (row.mark === 'detached') return colors.faint;
  return row.active ? colors.fg : colors.muted;
}

export function CompactSidebar({ onExpand, onSwitch, onOpen, onTabMenu, onNewIn, onTerminalIn, onNotice, onNewWorkspace, onDeleteWorkspace }: CompactSidebarProps) {
  useTheme();
  const t = useT();
  const { machines } = useFleetSnapshot();
  const tabs = useTabsSnapshot();
  const names = useWorkspaceNamesHere();
  const remembered = useRememberedHere();
  const { workspaces } = useMemo(() => sidebarWorkspaces(machines, tabs, names, remembered), [machines, tabs, names, remembered]);
  const [menu, setMenu] = useState<WorkspaceData | null>(null);
  const [tileMenu, setTileMenu] = useState<WorkspaceData | null>(null);
  const canTerminal = (machineId: string) => machines.some((v) => v.machine.id === machineId && v.state === 'connected' && v.capabilities.terminalSessions);
  const act = (run: () => void) => () => {
    setMenu(null);
    run();
  };
  const continueIn = (w: WorkspaceData) => {
    const row = lastUnopened(w);
    if (row) onOpen(row);
    else onNotice(t('workspace.continue_last_session.none'));
  };
  return (
    <View testID="compact-sidebar" style={styles.column}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('workspace.sidebar.expand')}
        onPress={onExpand}
        hitSlop={4}
        style={({ pressed }) => [styles.toggle, pressed && styles.pressed]}
      >
        <Ico name="panel-left-open" color={colors.muted} size={16} />
      </Pressable>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.list} showsVerticalScrollIndicator={false}>
        {workspaces.map((w, index) => {
          const hue = markHue(w.name);
          const open = w.rows.filter((r) => r.tab);
          return (
            <View key={w.key} style={styles.group}>
              <Pressable
                testID={`compact-workspace-${index}`}
                accessibilityRole="button"
                accessibilityLabel={w.name}
                accessibilityState={{ selected: w.active }}
                onPress={() => onSwitch(w)}
                onLongPress={onDeleteWorkspace ? () => setTileMenu(w) : undefined}
                hitSlop={6}
                style={({ pressed }) => [
                  styles.tile,
                  index > 0 && styles.apart,
                  { backgroundColor: pressed ? colors.surfaceHover : alpha(hue, 0.12), borderColor: w.active ? hue : 'transparent' },
                ]}
              >
                <Text style={[styles.glyph, { color: hue }]}>{initials(w.name, 2)}</Text>
              </Pressable>
              {open.map((row, i) => {
                const title = sessionTitle(row.session);
                const color = tone(row);
                return (
                  <Pressable
                    key={row.key}
                    testID={`compact-tab-${row.key}`}
                    accessibilityRole="tab"
                    accessibilityLabel={title}
                    accessibilityState={{ selected: row.active }}
                    onPress={() => onOpen(row)}
                    onLongPress={() => onTabMenu(row.key)}
                    hitSlop={{ left: 6, right: 6 }}
                    style={({ pressed }) => [styles.session, row.active && styles.raised, pressed && !row.active && styles.pressed]}
                  >
                    <Ico name="bot" color={color} size={12} />
                    <Text style={[styles.number, { color }]}>{String(i + 1)}</Text>
                  </Pressable>
                );
              })}
              {/* An empty workspace keeps its button, or there would be nothing to open in it. */}
              {w.active || open.length === 0 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('workspace.sidebar.new_agent_or_terminal_short')}
                  onPress={() => setMenu(w)}
                  hitSlop={{ left: 6, right: 6 }}
                  style={({ pressed }) => [styles.session, pressed && styles.pressed]}
                >
                  <Ico name="plus" color={colors.muted} size={14} />
                </Pressable>
              ) : null}
            </View>
          );
        })}
      </ScrollView>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('workspace.menu.new_workspace')}
        onPress={onNewWorkspace}
        hitSlop={6}
        style={({ pressed }) => [styles.folder, pressed && styles.pressed]}
      >
        <Ico name="folder-plus" color={colors.muted} size={14} />
      </Pressable>
      {menu ? (
        <WorkspaceAddMenu
          name={menu.name}
          onAgent={act(() => onNewIn(menu.machineId, menu.root))}
          onTerminal={canTerminal(menu.machineId) ? act(() => onTerminalIn(menu.machineId, menu.root)) : null}
          onContinue={act(() => continueIn(menu))}
          onClose={() => setMenu(null)}
        />
      ) : null}
      {tileMenu && onDeleteWorkspace ? (
        <WorkspaceRowMenu
          name={tileMenu.name}
          onDelete={
            deletable(tileMenu, machines)
              ? () => {
                  setTileMenu(null);
                  onDeleteWorkspace(tileMenu);
                }
              : null
          }
          onClose={() => setTileMenu(null)}
        />
      ) : null}
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  column: { flex: 1, alignItems: 'center', gap: 4, paddingVertical: 8 },
  toggle: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  scroll: { flex: 1, alignSelf: 'stretch' },
  list: { alignItems: 'center', paddingHorizontal: RAIL_INSET, gap: 4 },
  group: { alignItems: 'center' },
  apart: { marginTop: GROUP_GAP },
  tile: { width: TILE, height: TILE, alignItems: 'center', justifyContent: 'center', borderRadius: 6, borderWidth: 1 },
  glyph: { fontSize: 11, fontWeight: '700', lineHeight: 13 },
  session: { flexDirection: 'row', gap: 1, width: TILE, height: SESSION_HEIGHT, marginTop: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  number: { fontSize: type.meta, fontFamily: type.monoFamily },
  raised: { backgroundColor: colors.raised },
  pressed: { backgroundColor: colors.surfaceHover },
  folder: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
}));
