import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { useT } from '../i18n';
import { useTunnel } from '../state/FleetContext';
import { parseTunnel } from '../relay/switching';
import type { MachineView } from '../machines/fleet';
import { useFleet, useFleetSnapshot } from '../state/FleetContext';
import { colors, field, space, type } from '../theme';
import { Button, styles as common } from '../ui/common';
import { FormScrollView } from '../ui/FormScrollView';
import { RemoveMachineSheet, RenameMachineSheet } from '../ui/MachineSheets';
import { Spinner } from '../ui/motion';
import { CONNECTION_WORDS, sidebarMachines } from '../shell/sidebar';
import { Section } from './SettingsParts';
import { themed, useTheme } from '../theme/store';

export function MachinesScreen({ onScan }: { onScan?(): void } = {}) {
  useTheme();
  const t = useT();
  const fleet = useFleet();
  const { machines } = useFleetSnapshot();
  const [sheet, setSheet] = useState<{ kind: 'rename' | 'remove'; view: MachineView } | null>(null);
  const rows = sidebarMachines(machines);
  return (
    <View style={common.screen}>
      <FormScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Section icon="server" title={t('workspace.machines.section')} description={t('native.machines.description')}>
          {rows.length === 0 ? <Text style={styles.quiet}>{t('native.machines.none_dot')}</Text> : null}
          {rows.map((m, i) => {
            const view = machines[i];
            const word = CONNECTION_WORDS[m.state];
            const dot = m.state === 'connected' ? colors.success : m.state === 'unreachable' ? colors.warning : colors.danger;
            return (
              <View key={m.id} testID="machine-card" accessible={false} accessibilityLabel={`${m.name}, ${word}`} style={styles.machine}>
                <View style={styles.head}>
                  <Text style={styles.name} numberOfLines={1}>
                    {m.name}
                  </Text>
                  <View style={styles.state}>
                    {m.state === 'connecting' ? <Spinner color={colors.muted} size={10} /> : <View style={[styles.dot, { backgroundColor: dot }]} />}
                    <Text style={styles.word}>{word}</Text>
                  </View>
                </View>
                <Text style={styles.address}>{m.address}</Text>
                {m.via ? <Text style={styles.via}>{t('native.machines.via', { host: m.via })}</Text> : null}
                {m.state === 'connected' ? (
                  <Text style={styles.quiet}>{t.n('native.machines.sessions', m.count)}</Text>
                ) : m.reason && (m.state === 'unreachable' || m.state === 'refused') ? (
                  <Text style={styles.quiet}>{m.reason}</Text>
                ) : null}
                {m.unreachable.length ? (
                  <View style={styles.unreachable}>
                    <Text style={common.eyebrow}>{t('native.machines.unreachable_here')}</Text>
                    {m.unreachable.map((u, j) => (
                      <View key={`${u.name}-${j}`} accessible accessibilityLabel={`${u.name}: ${u.reason}`}>
                        <Text style={styles.unreachableName}>{u.name}</Text>
                        <Text style={styles.quiet}>{u.reason}</Text>
                      </View>
                    ))}
                  </View>
                ) : null}
                <View style={styles.actions}>
                  <Button small kind="secondary" icon="pencil" label={t('settings.remote.machines.rename')} accessibilityLabel={t('native.machines.rename_named', { name: m.name })} onPress={() => setSheet({ kind: 'rename', view })} />
                  <Button small kind="ghost" label={t('session.composer.remove')} accessibilityLabel={t('native.machines.remove_named', { name: m.name })} onPress={() => setSheet({ kind: 'remove', view })} />
                </View>
              </View>
            );
          })}
        </Section>
        <AddMachine onAdd={(name, address) => fleet.store.add({ name, address })} onScan={onScan} />
        <TunnelCard onScan={onScan} />
      </FormScrollView>
      {sheet?.kind === 'rename' ? <RenameMachineSheet machine={sheet.view.machine} onClose={() => setSheet(null)} /> : null}
      {sheet?.kind === 'remove' ? <RemoveMachineSheet machine={sheet.view.machine} via={sheet.view.via} onClose={() => setSheet(null)} /> : null}
    </View>
  );
}

function TunnelCard({ onScan }: { onScan?(): void }) {
  useTheme();
  const t = useT();
  const tunnel = useTunnel();
  const [link, setLink] = useState(tunnel?.get() ?? '');
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!tunnel) return;
    return tunnel.subscribe(() => { setLink(tunnel.get()); setError(''); });
  }, [tunnel]);
  if (!tunnel) return null;
  const save = async () => {
    const value = link.trim();
    const parsed = parseTunnel(value);
    if (value && !parsed) {
      setError(t(/\s/.test(value) ? 'native.machines.spaces' : /^(?:https:\/\/)?[\w.-]+\/?$/i.test(value) ? 'native.machines.prefix' : 'native.machines.tunnel_invalid'));
      return;
    }
    setError('');
    try {
      await tunnel.set(parsed ? 'https://' + parsed.host + '/' + parsed.prefix + '/' : '');
    } catch {
      setError(t('native.machines.save_failed'));
      return;
    }
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  };
  return (
    <Section icon="globe" title={t('native.machines.tunnel_title')} description={t('native.machines.tunnel_description')}>
      <TextInput
        secureTextEntry
        value={link}
        onChangeText={(text) => {
          setSaved(false);
          setLink(text);
          setError('');
        }}
        placeholder="https://tunnel.example.com/<prefix>/"
        accessibilityLabel={t('native.machines.tunnel_title')}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        onSubmitEditing={() => void save()}
        style={[styles.input, styles.mono]}
        placeholderTextColor={colors.faint}
        selectionColor={colors.accent}
      />
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      <View style={styles.actions}>
        {onScan ? <Button kind="secondary" icon="scan-qr-code" label={t('native.machines.scan_tunnel')} onPress={onScan} /> : null}
        <Button kind="primary" label={saved ? t('native.machines.tunnel_saved') : t('files.viewer.save')} onPress={() => void save()} />
      </View>
    </Section>
  );
}

function AddMachine({ onAdd, onScan }: { onAdd: (name: string, address: string) => Promise<unknown>; onScan?(): void }) {
  useTheme();
  const t = useT();
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');
  const add = async () => {
    try {
      await onAdd(name, address);
      setName('');
      setAddress('');
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <Section icon="plus" title={t('workspace.machines.add')} description={t('native.machines.add_description')}>
      <TextInput
        value={address}
        onChangeText={setAddress}
        placeholder="tailscale://host"
        accessibilityLabel={t('native.machines.address')}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        onSubmitEditing={() => void add()}
        style={[styles.input, styles.mono]}
        placeholderTextColor={colors.faint}
        selectionColor={colors.accent}
      />
      <TextInput
        value={name}
        onChangeText={setName}
        placeholder={t('native.machines.name_optional')}
        accessibilityLabel={t('bots.name')}
        style={styles.input}
        placeholderTextColor={colors.faint}
        selectionColor={colors.accent}
      />
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      <View style={styles.actions}>
        {onScan ? <Button kind="secondary" icon="scan-qr-code" label={t('native.discovery.scan_qr')} onPress={onScan} /> : null}
        <Button kind="primary" label={t('settings.remote.machines.add')} onPress={() => void add()} disabled={!address.trim()} />
      </View>
    </Section>
  );
}

const styles = themed(() => StyleSheet.create({
  content: { padding: space.section, gap: space.section },
  machine: { gap: 4, paddingVertical: space.inset, borderTopWidth: 1, borderTopColor: colors.border },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.gap },
  name: { flex: 1, color: colors.fg, fontSize: type.body, fontWeight: '600' },
  state: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  word: { color: colors.muted, fontSize: 12 },
  address: { color: colors.fg, fontSize: 12, fontFamily: type.monoFamily },
  via: { color: colors.info, fontSize: type.tab },
  quiet: { color: colors.muted, fontSize: 12 },
  unreachable: { gap: 6, marginTop: space.gap },
  unreachableName: { color: colors.fg, fontSize: type.tab, fontWeight: '600' },
  actions: { flexDirection: 'row', gap: space.gap, justifyContent: 'flex-end', marginTop: space.gap },
  input: { ...field(), minHeight: 40, color: colors.fg, fontSize: type.body },
  mono: { fontFamily: type.monoFamily, fontSize: type.mono },
  error: { color: colors.danger, fontSize: type.tab },
}));
