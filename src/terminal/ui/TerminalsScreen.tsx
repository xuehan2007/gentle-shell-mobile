import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useT } from '../../i18n';
import type { RelayClient } from '../../relay/client';
import { closeTerminal, listTerminals } from '../../relay/terminals';
import type { TerminalEntry } from '../../relay/tools';
import { card, colors, radius, space, touch, type } from '../../theme';
import { Button, styles as common } from '../../ui/common';
import { ConfirmSheet } from '../../ui/ConfirmSheet';
import { Icon } from '../../ui/Icon';
import { MachineGate } from '../../ui/MachineGate';
import { Spinner } from '../../ui/motion';
import { useAsync } from '../../ui/useAsync';
import { forget } from '../registry';
import { useFolderLabel } from './useFolderLabel';
import { themed, useTheme } from '../../theme/store';

export interface TerminalsScreenProps {
  machineId: string;
  /** Where a new shell opens (`~` when none). */
  cwd?: string;
  /** Show `terminal`, which runs in `cwd`; `undefined` opens a new shell there. */
  onOpen(terminal: string | undefined, cwd: string): void;
}

export function TerminalsScreen({ machineId, cwd, onOpen }: TerminalsScreenProps) {
  useTheme();
  const t = useT();
  return (
    <MachineGate machineId={machineId} needs="terminalSessions" unavailable={t('native.terminal.unavailable')} icon="jobs">
      {(client, name) => <TerminalList client={client} machineName={name} cwd={cwd} onOpen={onOpen} />}
    </MachineGate>
  );
}

function TerminalList({ client, machineName, cwd = '~', onOpen }: { client: RelayClient; machineName: string } & Pick<TerminalsScreenProps, 'cwd' | 'onOpen'>) {
  useTheme();
  const t = useT();
  const folder = useFolderLabel(client, cwd);
  const list = useAsync(() => listTerminals(client), [client]);
  const [ending, setEnding] = useState<TerminalEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const [endError, setEndError] = useState('');

  const end = async () => {
    if (!ending) return;
    setBusy(true);
    setEndError('');
    try {
      await closeTerminal(client, ending.terminal);
      forget(client, ending.terminal);
      setEnding(null);
      list.reload();
    } catch (error) {
      setEndError(error instanceof Error ? error.message : String(error));
    }
    setBusy(false);
  };

  const terminals = list.data ?? [];
  return (
    <View style={common.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <Button kind="primary" label={t('native.terminal.new_in', { folder })} onPress={() => onOpen(undefined, cwd)} />
        {list.loading && !list.data ? (
          <View style={styles.status}>
            <Spinner color={colors.muted} size={14} />
            <Text style={styles.muted}>{t('native.terminal.listing')}</Text>
          </View>
        ) : list.error ? (
          <View style={styles.status}>
            <Text accessibilityRole="alert" style={styles.error}>{t('native.terminal.list_failed', { error: list.error })}</Text>
            <Button label={t('session.view.try_again')} onPress={list.reload} />
          </View>
        ) : terminals.length === 0 ? (
          <Text style={styles.muted}>{t('native.terminal.none', { machine: machineName })}</Text>
        ) : (
          <View style={styles.list}>
            <Text style={common.eyebrow}>{t('native.terminal.running_on', { machine: machineName })}</Text>
            {terminals.map((entry) => (
              <View key={entry.terminal} style={styles.row}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('native.terminal.in', { folder: entry.cwd || '~' })}
                  onPress={() => onOpen(entry.terminal, entry.cwd || '~')}
                  style={({ pressed }) => [styles.open, pressed && { backgroundColor: colors.surfaceHover }]}
                >
                  <Icon name="jobs" color={colors.accent} size={16} />
                  <Text style={styles.cwd} numberOfLines={1} ellipsizeMode="head">
                    {entry.cwd || '~'}
                  </Text>
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel={t('native.terminal.end_in', { folder: entry.cwd || '~' })} onPress={() => setEnding(entry)} hitSlop={6} style={styles.end}>
                  <Icon name="x" color={colors.muted} size={16} />
                </Pressable>
              </View>
            ))}
          </View>
        )}
        <Text style={styles.hint}>{t('native.terminal.hint')}</Text>
      </ScrollView>
      {ending ? (
        <ConfirmSheet
          title={t('native.terminal.end_title')}
          body={t('native.terminal.end_body_in', { folder: ending.cwd || '~', machine: machineName })}
          confirm={t('native.terminal.end_confirm')}
          busy={busy}
          error={endError}
          onConfirm={() => void end()}
          onCancel={() => setEnding(null)}
        />
      ) : null}
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  content: { padding: space.gap, gap: space.section },
  status: { flexDirection: 'row', alignItems: 'center', gap: space.gap, flexWrap: 'wrap' },
  list: { gap: space.gutter },
  row: { ...card(), flexDirection: 'row', alignItems: 'center' },
  open: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.inset, minHeight: touch, paddingHorizontal: space.inset, borderRadius: radius.row },
  cwd: { flex: 1, color: colors.fg, fontFamily: type.monoFamily, fontSize: type.mono },
  end: { width: touch, height: touch, alignItems: 'center', justifyContent: 'center' },
  muted: { color: colors.muted, fontSize: type.tab },
  error: { color: colors.danger, fontSize: type.tab },
  hint: { color: colors.faint, fontSize: type.tab },
}));
