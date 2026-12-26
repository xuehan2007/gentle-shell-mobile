import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useT } from '../i18n';
import { colors, space, touch, type } from '../theme';
import { themed, useTheme } from '../theme/store';
import { BottomSheet } from '../ui/BottomSheet';
import { Ico, type IcoName } from '../ui/Lucide';
import type { MachineTool } from './sidebar';

/** Each machine tool's icon, in its row and its "+" menu. */
export const TOOL_ICON: Record<MachineTool, IcoName> = {
  terminal: 'square-terminal',
  files: 'files',
  git: 'git-branch',
  bots: 'bot',
  memory: 'brain',
};

interface Item {
  icon: IcoName;
  label: string;
  detail?: string;
  onPress: (() => void) | null;
}

function MenuItem({ icon, label, detail, onPress }: Item) {
  useTheme();
  return (
    <Pressable
      accessibilityRole="menuitem"
      accessibilityLabel={label}
      accessibilityState={onPress ? undefined : { disabled: true }}
      disabled={!onPress}
      onPress={onPress ?? undefined}
      style={({ pressed }) => [styles.row, pressed && styles.pressed, !onPress && styles.off]}
    >
      <View style={styles.icon}>
        <Ico name={icon} color={colors.petal} size={14} />
      </View>
      <View style={styles.text}>
        <Text style={styles.label}>{label}</Text>
        {detail ? <Text style={styles.detail}>{detail}</Text> : null}
      </View>
    </Pressable>
  );
}

/** A new agent or terminal in the workspace's folder, or its last session again. */
export function WorkspaceAddMenu({
  name,
  onAgent,
  onTerminal,
  onContinue,
  onClose,
}: {
  name: string;
  onAgent(): void;
  onTerminal: (() => void) | null;
  onContinue(): void;
  onClose(): void;
}) {
  const t = useT();
  return (
    <BottomSheet title={name} onClose={onClose}>
      <MenuItem icon="bot" label={t('workspace.menu.new_agent')} onPress={onAgent} />
      <MenuItem icon="square-terminal" label={t('workspace.menu.new_terminal')} onPress={onTerminal} />
      <MenuItem icon="history" label={t('workspace.menu.continue_last_session')} onPress={onContinue} />
    </BottomSheet>
  );
}

/**
 * Launcher: a shell in the machine's home folder, or an agent in a folder chosen there (the
 * desktop's two), then the machine's tools its server offers (Files, Git…), which the desktop
 * reaches from its own sidebar panes.
 */
export function MachineAddMenu({
  name,
  onTerminal,
  onAgent,
  tools = [],
  onClose,
}: {
  name: string;
  onTerminal: (() => void) | null;
  onAgent(): void;
  tools?: readonly { tool: MachineTool; label: string; onPress(): void }[];
  onClose(): void;
}) {
  const t = useT();
  return (
    <BottomSheet title={name} onClose={onClose}>
      <MenuItem
        icon="square-terminal"
        label={t('workspace.pane_kind.terminal')}
        detail={onTerminal ? t('native.terminal.in', { folder: '~' }) : t('workspace.machines.terminal_unavailable')}
        onPress={onTerminal}
      />
      <MenuItem icon="bot" label={t('workspace.pane_kind.agent')} detail={t('workspace.machines.agent_folder')} onPress={onAgent} />
      {tools.map((item) => (
        <MenuItem key={item.tool} icon={TOOL_ICON[item.tool]} label={item.label} onPress={item.onPress} />
      ))}
    </BottomSheet>
  );
}

const styles = themed(() => StyleSheet.create({
  // ui/OptionRow.tsx's row: the desktop's two-line menu row at touch height.
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: touch, paddingHorizontal: space.inset, paddingVertical: 6, borderRadius: 8 },
  pressed: { backgroundColor: colors.surfaceHover },
  off: { opacity: 0.45 },
  icon: { width: 26, height: 26, borderRadius: 6, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.well, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, gap: 1 },
  label: { color: colors.fg, fontSize: type.body },
  detail: { color: colors.muted, fontSize: 12 },
}));
