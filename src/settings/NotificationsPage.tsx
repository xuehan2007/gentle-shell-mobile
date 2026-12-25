import { useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform, StyleSheet, Text, TextInput, View } from 'react-native';

import { useT } from '../i18n';
import type { MachineView } from '../machines/fleet';
import { usePhoneNotifications } from '../notifications';
import { useLiveUpdates } from '../notifications/live';
import { usePhonePush, type PushError } from '../notifications/push';
import { defaultWebAddress } from '../notifications/push/route';
import type { RelayClient } from '../relay/client';
import { readNtfySetting, type NotifyStatus, type NtfyRefusal } from '../relay/notify';
import { Section } from '../screens/SettingsParts';
import { useFleet, useFleetSnapshot } from '../state/FleetContext';
import { colors, field, space, type } from '../theme';
import { themed, useTheme } from '../theme/store';
import { Button, styles as common } from '../ui/common';
import { FormScrollView } from '../ui/FormScrollView';
import { Choice, Note, Row, Setting, Switch } from './parts';

export function NotificationsPage() {
  useTheme();
  const t = useT();
  const fleet = useFleet();
  const { machines } = useFleetSnapshot();
  const reachable = machines.filter((m) => m.state === 'connected' && fleet.client(m.machine.id));
  return (
    <FormScrollView style={common.screen} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
      <PhoneSection />
      {Platform.OS === 'android' ? <LiveSection /> : null}
      <PushSection machines={reachable} />
      {reachable.length ? (
        reachable.map((m) => <NtfySection key={m.machine.id} client={fleet.client(m.machine.id)!} machine={m.machine.name} />)
      ) : (
        <Note tone="info">{t('native.notify.ntfy.none')}</Note>
      )}
    </FormScrollView>
  );
}

function PhoneSection() {
  useTheme();
  const t = useT();
  const { service, state } = usePhoneNotifications();
  return (
    <Section icon="bell" title={t('native.notify.phone.section')} description={t('native.notify.phone.description')}>
      <Setting label={t('native.notify.phone.switch')} hint={t('native.notify.phone.hint')}>
        <Switch label={t('native.notify.phone.switch')} value={state.enabled} pending={state.busy} disabled={!service} onChange={(on) => void service?.setEnabled(on)} />
      </Setting>
      {state.enabled && ([
        ['needs-you', t('settings.notifications.alert_needs_you')],
        ['failed', t('native.notify.failed')],
        ['finished', t('native.notify.finished')],
      ] as const).map(([event, label]) => (
        <Setting key={event} label={label}>
          <Switch label={label} value={!state.muted?.includes(event)} onChange={(on) => void service?.setEvent(event, on)} />
        </Setting>
      ))}
      {state.denied && !state.enabled ? <Note tone="warning">{t('native.notify.phone.denied')}</Note> : null}
      {state.error ? <Note tone="danger">{t('native.notify.phone.unavailable', { error: state.error })}</Note> : null}
    </Section>
  );
}

const ANDROID_16 = 36;

function onSamsungWithLiveUpdates(): boolean {
  if (Platform.OS !== 'android' || Platform.Version < ANDROID_16) return false;
  const { Brand, Manufacturer } = Platform.constants;
  return [Brand, Manufacturer].some((name) => name?.toLowerCase() === 'samsung');
}

const openDeveloperOptions = () =>
  Linking.sendIntent('android.settings.APPLICATION_DEVELOPMENT_SETTINGS')
    .catch(() => Linking.openSettings())
    .catch(() => undefined);

function SamsungNote() {
  useTheme();
  const t = useT();
  return (
    <>
      <Note tone="info">{t('native.live.samsung_note')}</Note>
      <View style={styles.actions}>
        <Button small icon="settings" label={t('native.live.samsung_open')} onPress={() => void openDeveloperOptions()} />
      </View>
    </>
  );
}

function LiveSection() {
  useTheme();
  const t = useT();
  const { live, state } = useLiveUpdates();
  useEffect(() => {
    if (!live) return;
    const sub = AppState.addEventListener('change', (now) => {
      if (now === 'active') void live.read();
    });
    return () => sub.remove();
  }, [live]);
  const title = t('native.live.section');
  if (!live || !state?.supported) {
    return (
      <Section icon="activity" title={title}>
        <Note tone="info">{t('native.live.missing_module')}</Note>
      </Section>
    );
  }
  return (
    <Section icon="activity" title={title} description={t('native.live.description')}>
      <Setting label={t('native.live.switch')} hint={t('native.live.switch_hint')}>
        <Switch label={t('native.live.switch')} value={state.enabled} pending={state.busy} onChange={(on) => void live.setEnabled(on)} />
      </Setting>
      {state.denied && !state.enabled ? <Note tone="warning">{t('native.notify.phone.denied')}</Note> : null}
      {state.enabled && state.canPromote && !state.promoted ? <Note tone="info">{t('native.live.not_promoted')}</Note> : null}
      <View style={styles.actions}>
        <Button small icon="settings" label={t(state.canPromote ? 'native.live.settings_promoted' : 'native.live.settings_channel')} onPress={() => void live.openSettings()} />
      </View>
      {onSamsungWithLiveUpdates() ? <SamsungNote /> : null}
    </Section>
  );
}

type Translate = ReturnType<typeof useT>;

function pushErrorText(t: Translate, error: PushError, address: string): string {
  switch (error.kind) {
    case 'web-off':
      return t('native.notify.push.error.web_off', { address });
    case 'refused':
      return t('native.notify.push.error.refused', { why: error.why });
    case 'unavailable':
      return t('native.notify.push.error.unavailable');
    case 'rejected':
      return t('native.notify.push.error.rejected', { why: error.why });
    case 'failed':
      return t('native.notify.push.error.failed', { why: error.why });
    case 'no-distributor':
      return t('native.notify.push.no_distributor');
    case 'denied':
      return t('native.notify.phone.denied');
    case 'no-address':
      return t('native.notify.push.address_invalid');
    case 'no-endpoint':
      return t('native.notify.push.error.no_endpoint');
    case 'not-https':
      return t('native.notify.push.error.not_https');
    case 'unregistered':
      return t('native.notify.push.error.unregistered');
    case 'left-subscribed':
      return t('native.notify.push.error.left_subscribed');
  }
}

/** The host of an endpoint, never the whole URL (whoever knows it can push to this phone). */
const endpointHost = (endpoint: string | null) => (endpoint ? (/^https:\/\/([^/?#]+)/i.exec(endpoint)?.[1] ?? '') : '');

function PushSection({ machines }: { machines: MachineView[] }) {
  useTheme();
  const t = useT();
  const { push, state } = usePhonePush();
  const kept = machines.find((m) => m.machine.id === state?.machineId);
  const [machineId, setMachineId] = useState<string | null>(null);
  const machine = machines.find((m) => m.machine.id === machineId) ?? kept ?? machines.find((m) => !m.via) ?? machines[0] ?? null;
  const [address, setAddress] = useState<string | null>(null);
  const shownAddress = address ?? (machine && machine === kept && state?.address ? state.address : machine ? (defaultWebAddress(machine.machine) ?? '') : '');
  const title = t('native.notify.push.section');

  if (!push || !state) {
    return (
      <Section icon="bell" title={title}>
        <Note tone="info">{Platform.OS === 'ios' ? t('native.notify.push.ios') : t('native.notify.push.missing_module')}</Note>
      </Section>
    );
  }
  const { distributors, enabled, busy, error } = state;
  const distributor = distributors.find((d) => d.id === state.distributor) ?? distributors[0] ?? null;
  const canEnable = !!distributor && !!machine;
  const locked = enabled || busy;
  const toggle = (on: boolean) => {
    if (!on) return void push.disable();
    if (!distributor || !machine) return;
    void push.enable({ machineId: machine.machine.id, address: shownAddress, distributor: distributor.id });
  };
  return (
    <Section icon="bell" title={title} description={t('native.notify.push.description')}>
      {distributors.length === 0 ? (
        <>
          <Note tone="warning">{t('native.notify.push.no_distributor')}</Note>
          <View style={styles.actions}>
            <Button small icon="refresh-cw" label={t('native.notify.push.check_again')} onPress={() => void push.refresh()} />
          </View>
        </>
      ) : distributors.length === 1 ? (
        <Row label={t('native.notify.push.distributor')} value={distributors[0].label} />
      ) : (
        <Setting label={t('native.notify.push.distributor')}>
          <Choice<string>
            label={t('native.notify.push.distributor')}
            options={distributors.map((d) => ({ value: d.id, label: d.label }))}
            value={distributor?.id ?? null}
            disabled={locked}
            onChange={(id) => push.choose(id)}
          />
        </Setting>
      )}
      {machines.length === 0 ? (
        <Note tone="info">{t('native.notify.push.none_connected')}</Note>
      ) : machines.length === 1 ? (
        <Row label={t('native.notify.push.machine')} value={machines[0].machine.name} />
      ) : (
        <Setting label={t('native.notify.push.machine')} hint={t('native.notify.push.machine_hint')}>
          <Choice<string>
            label={t('native.notify.push.machine')}
            options={machines.map((m) => ({ value: m.machine.id, label: m.machine.name }))}
            value={machine?.machine.id ?? null}
            disabled={locked}
            onChange={(id) => {
              setMachineId(id);
              setAddress(null);
            }}
          />
        </Setting>
      )}
      {machine ? (
        <View style={styles.stacked}>
          <Text style={styles.label}>{t('native.notify.push.address')}</Text>
          <Text style={styles.hint}>{t('native.notify.push.address_hint')}</Text>
          <TextInput
            value={shownAddress}
            onChangeText={setAddress}
            editable={!locked}
            placeholder={t('native.notify.push.address_placeholder')}
            accessibilityLabel={t('native.notify.push.address')}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            style={[styles.input, styles.mono, error?.kind === 'no-address' && styles.invalid]}
            placeholderTextColor={colors.faint}
            selectionColor={colors.accent}
          />
        </View>
      ) : null}
      <Setting label={t('native.notify.push.switch')} hint={t('native.notify.push.switch_hint')}>
        <Switch label={t('native.notify.push.switch')} value={enabled} pending={busy} disabled={!enabled && !canEnable} onChange={toggle} />
      </Setting>
      {enabled && distributor ? <Note tone="success">{t('native.notify.push.registered', { distributor: distributor.label, host: endpointHost(state.endpoint) })}</Note> : null}
      {error ? <Note tone={error.kind === 'left-subscribed' ? 'warning' : 'danger'}>{pushErrorText(t, error, state.address ?? shownAddress)}</Note> : null}
    </Section>
  );
}

type Outcome = { kind: 'pending' } | { kind: 'ok' } | { kind: 'failed'; why: string };

const why = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function NtfySection({ client, machine }: { client: RelayClient; machine: string }) {
  useTheme();
  const t = useT();
  const [status, setStatus] = useState<NotifyStatus | null>(null);
  const [unread, setUnread] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [refused, setRefused] = useState<NtfyRefusal | null>(null);
  const [saved, setSaved] = useState<Outcome | null>(null);
  const [tested, setTested] = useState<Outcome | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    client.notifyStatus().then(
      (s) => {
        if (!live.current) return;
        setStatus(s);
        setUrl(s.ntfy?.url ?? '');
      },
      (error: unknown) => live.current && setUnread(why(error)),
    );
    return () => {
      live.current = false;
    };
  }, [client]);

  const took = (s: NotifyStatus) => {
    if (!live.current) return;
    setStatus(s);
    if (s.ntfy) setUrl(s.ntfy.url);
    setSaved({ kind: 'ok' });
  };
  const failed = (error: unknown) => live.current && setSaved({ kind: 'failed', why: why(error) });

  const apply = () => {
    const read = readNtfySetting({ url, token: token.trim() ? token : undefined });
    if ('refused' in read) {
      setRefused(read.refused);
      return;
    }
    setRefused(null);
    setSaved({ kind: 'pending' });
    // A token typed goes once: the field is cleared at once, whatever the answer.
    setToken('');
    client.setNtfy(read.setting).then(took, failed);
  };
  const off = () => {
    setRefused(null);
    setSaved({ kind: 'pending' });
    client.setNtfy(null).then(took, failed);
  };
  const test = () => {
    setTested({ kind: 'pending' });
    client.notifyTest().then(
      () => live.current && setTested({ kind: 'ok' }),
      (error: unknown) => live.current && setTested({ kind: 'failed', why: why(error) }),
    );
  };

  const title = `${t('settings.remote.notify.ntfy')} · ${machine}`;
  if (unread !== null) {
    return (
      <Section icon="bell" title={title}>
        <Note tone="danger">{t('native.notify.ntfy.unread', { error: unread })}</Note>
        <Note tone="info">{t('native.notify.ntfy.owner_only')}</Note>
      </Section>
    );
  }
  if (!status) {
    return (
      <Section icon="bell" title={title}>
        <Text style={styles.muted}>{t('native.notify.ntfy.loading')}</Text>
      </Section>
    );
  }
  const on = status.ntfy !== null;
  const pending = saved?.kind === 'pending';
  return (
    <Section icon="bell" title={title} description={t('native.notify.ntfy.description', { machine })}>
      <Setting label={t('settings.remote.notify.ntfy')}>
        <Choice<'off' | 'on'>
          label={t('settings.remote.notify.ntfy')}
          options={[
            { value: 'off', label: t('settings.toggle.off') },
            { value: 'on', label: t('settings.toggle.on') },
          ]}
          value={on ? 'on' : 'off'}
          pending={pending}
          onChange={(next) => (next === 'on' ? apply() : off())}
        />
      </Setting>
      <View style={styles.stacked}>
        <Text style={styles.label}>{t('settings.remote.notify.ntfy.url')}</Text>
        <Text style={styles.hint}>{t('settings.remote.notify.ntfy.url_hint')}</Text>
        <TextInput
          value={url}
          onChangeText={setUrl}
          placeholder={t('settings.remote.notify.ntfy.url_placeholder')}
          accessibilityLabel={t('settings.remote.notify.ntfy.url')}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          style={[styles.input, styles.mono, refused === 'url' && styles.invalid]}
          placeholderTextColor={colors.faint}
          selectionColor={colors.accent}
        />
      </View>
      <View style={styles.stacked}>
        <Text style={styles.label}>{t('settings.remote.notify.ntfy.token')}</Text>
        <Text style={styles.hint}>{t(status.ntfy?.tokenSet ? 'settings.remote.notify.ntfy.token_saved' : 'settings.remote.notify.ntfy.token_hint')}</Text>
        <TextInput
          value={token}
          onChangeText={setToken}
          placeholder={t('settings.remote.notify.ntfy.token_placeholder')}
          accessibilityLabel={t('settings.remote.notify.ntfy.token')}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          importantForAutofill="no"
          style={[styles.input, styles.mono, refused === 'token' && styles.invalid]}
          placeholderTextColor={colors.faint}
          selectionColor={colors.accent}
        />
      </View>
      {refused ? <Note tone="danger">{t(refused === 'url' ? 'settings.remote.notify.ntfy.url_invalid' : 'settings.remote.notify.ntfy.token_invalid')}</Note> : null}
      {saved?.kind === 'ok' ? <Note tone="success">{t('native.notify.ntfy.saved')}</Note> : null}
      {saved?.kind === 'failed' ? <Note tone="danger">{t('native.notify.ntfy.save_failed', { error: saved.why })}</Note> : null}
      <View style={styles.actions}>
        <Button small kind="primary" icon="check" label={t('native.notify.ntfy.save')} disabled={pending} onPress={apply} />
        <Button small icon="bell" label={t('settings.remote.notify.test')} disabled={!on || tested?.kind === 'pending'} onPress={test} />
      </View>
      {tested?.kind === 'pending' ? <Text style={styles.muted}>{t('settings.remote.notify.testing')}</Text> : null}
      {tested?.kind === 'ok' ? <Note tone="success">{t('settings.remote.notify.tested')}</Note> : null}
      {tested?.kind === 'failed' ? <Note tone="danger">{t('settings.remote.notify.test_failed', tested.why)}</Note> : null}
    </Section>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    page: { padding: space.section, gap: space.section },
    stacked: { gap: 4, paddingVertical: space.gap, borderTopWidth: 1, borderTopColor: colors.border },
    label: { color: colors.fg, fontSize: type.body },
    hint: { color: colors.muted, fontSize: 12, lineHeight: 17 },
    input: { ...field(), minHeight: 40, color: colors.fg, fontSize: type.body, marginTop: 4 },
    mono: { fontFamily: type.monoFamily, fontSize: 12.5 },
    invalid: { borderColor: colors.danger },
    muted: { color: colors.muted, fontSize: 12, paddingVertical: space.gap },
    actions: { flexDirection: 'row', gap: space.gap, marginTop: space.gap },
  }),
);
