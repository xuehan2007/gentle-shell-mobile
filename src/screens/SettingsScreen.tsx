// Settings as the desktop's Configuration (crates/app/src/features/settings/
// navigation.rs, pages/): the categories as a list, each with its icon on
// an accent tile, then a page of sections. Only categories with something
// on the phone are listed (`settingsPages.ts`, which says why the others
// are left out): General (a machine's Gentle Shell status, where agents
// run, voice dictation, diagnostics), its Voice models page (
// `settings/VoiceModelsPage.tsx`), Appearance (`AppearancePage.tsx`), Agents (a machine's
// Gentle AI settings; a pointer to the session's own controls), Models (a
// machine's profiles and sign-ins), Remote access (the machines),
// Notifications (this phone's and each machine's ntfy,
// `settings/NotificationsPage.tsx`), its Water reminder page (
// `settings/WaterReminderPage.tsx`), Updates (a machine's Gentle Shell and
// Engram, `settings/UpdatesSection.tsx`) and About
// (version, transport, third-party licenses). The machine-backed sections
// live in `src/settings`. About also hides the scene check (`SceneCheck.tsx`,
// a long press on the version). Usage has its own screen, as on the desktop
// (palette "Usage & stats").

import Constants from 'expo-constants';
import { useState, useSyncExternalStore } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { chooseLanguage, getPreference, LANGUAGES, subscribeLanguage, useLanguage, useT, type LanguagePreference, type Translate } from '../i18n';
import type { KeyValueStorage } from '../machines/store';
import type { OpenScreen } from '../shell/routes';
import { useFleet, useFleetSnapshot } from '../state/FleetContext';
import { current } from '../theme/appearance';
import { AppearancePage } from './AppearancePage';
import { DEPENDENCIES, LICENSE_TEXTS, NERD_FONT_ICON_SETS } from './licenses.generated';

import { alpha, colors, space, touch, type } from '../theme';
import { Button, styles as common } from '../ui/common';
import { Ico, type IcoName } from '../ui/Lucide';
import { MachinesScreen } from './MachinesScreen';
import { GentleAiSection } from '../settings/GentleAiSection';
import { GentleShellSection } from '../settings/GentleShellSection';
import { MachineDesktop } from '../settings/MachineDesktop';
import { NotificationsPage } from '../settings/NotificationsPage';
import { AppUpdateSection } from '../settings/AppUpdateSection';
import { UpdatesSection } from '../settings/UpdatesSection';
import { VoiceModelsPage } from '../settings/VoiceModelsPage';
import { VoiceSection } from '../settings/VoiceSection';
import { WaterReminderPage } from '../settings/WaterReminderPage';
import { Droplets } from '../hydration/Droplets';
import { Choice, Note, Setting } from '../settings/parts';
import { ProvidersSummary } from '../settings/ProvidersSummary';
import { Fact, Section } from './SettingsParts';
import { shownCategories, type SettingsIcon, type SettingsPageId } from './settingsPages';
import { themed, useTheme } from '../theme/store';
import { MicIcon } from '../voice/MicIcon';
import { MODEL_CREDITS } from '../voice/models/credits';

const ICONS: Record<Exclude<SettingsIcon, 'droplets' | 'mic'>, IcoName> = {
  settings: 'settings',
  sparkles: 'sparkles',
  'shield-check': 'shield-check',
  cpu: 'cpu',
  plug: 'puzzle',
  globe: 'globe',
  bell: 'bell',
  puzzle: 'puzzle',
  'refresh-cw': 'refresh-cw',
  info: 'info',
};

export function SettingsScreen({ onOpen }: { onOpen(page: SettingsPageId): void }) {
  useTheme();
  useLanguage();
  return (
    <ScrollView style={common.screen} contentContainerStyle={styles.list}>
      {shownCategories().map((c) => (
        <Pressable
          key={c.id}
          testID="settings-category"
          accessibilityRole="button"
          accessibilityLabel={c.label}
          onPress={() => onOpen(c.id)}
          style={({ pressed }) => [styles.category, pressed && styles.pressed]}
        >
          <View style={styles.tile}><CategoryIcon icon={c.icon} /></View>
          <View style={styles.text}>
            <Text style={styles.label}>{c.label}</Text>
            <Text style={styles.detail} numberOfLines={1}>
              {c.description ?? c.sections.join(' · ')}
            </Text>
          </View>
          <Ico name="chevron-right" color={colors.faint} size={14} />
        </Pressable>
      ))}
    </ScrollView>
  );
}

function CategoryIcon({ icon }: { icon: SettingsIcon }) {
  useTheme();
  if (icon === 'droplets') return <Droplets color={colors.accent} size={14} />;
  if (icon === 'mic') return <MicIcon listening={false} color={colors.accent} />;
  return <Ico name={ICONS[icon]} color={colors.accent} size={14} />;
}

export interface SettingsPageProps {
  page: SettingsPageId;
  demo: boolean;
  onOpen?: OpenScreen;
  onBack?(): void;
}

export function SettingsPageScreen({ page, demo, onOpen, onBack }: SettingsPageProps) {
  useTheme();
  if (page === 'remote-access') return <MachinesScreen onScan={() => onOpen?.({ name: 'ScanMachine' })} />;
  if (page === 'about') return <AboutPage demo={demo} />;
  if (page === 'general') return <GeneralPage demo={demo} onOpen={onOpen} />;
  if (page === 'appearance') return <AppearancePage />;
  if (page === 'agents') return <AgentsPage onBack={onBack} />;
  if (page === 'models') return <ModelsPage onOpen={onOpen} />;
  if (page === 'notifications') return <NotificationsPage />;
  if (page === 'water') return <WaterReminderPage />;
  if (page === 'voice-models') return <VoiceModelsPage />;
  if (page === 'updates') return <UpdatesPage />;
  return <View style={common.screen} />;
}

function GeneralPage({ demo, onOpen }: { demo: boolean; onOpen?: OpenScreen }) {
  useTheme();
  const { machines } = useFleetSnapshot();
  const connected = machines.filter((m) => m.state === 'connected').length;
  const t = useT();
  const version = Constants.expoConfig?.version ?? t('session.view.unknown');
  const platform = `${Platform.OS === 'ios' ? 'iOS' : Platform.OS === 'android' ? 'Android' : Platform.OS} ${String(Platform.Version)}`;
  return (
    <ScrollView style={common.screen} contentContainerStyle={styles.page}>
      <LanguageSection />
      <MachineDesktop>{(link, m) => <GentleShellSection link={link} machine={m.machine.name} />}</MachineDesktop>
      <Section icon="server" title={t('settings.general.runs_on.section')} description={t('native.settings.runs_on_description')}>
        <Fact
          label={t('workspace.machines.section')}
          value={t('native.settings.machines_connected', { connected, total: machines.length })}
          accessibilityLabel={`${t('workspace.machines.section')}: ${t('native.settings.machines_connected', { connected, total: machines.length })}`}
        />
        <View style={styles.actions}>
          <Button small icon="globe" label={t('settings.nav.remote_access')} onPress={() => onOpen?.({ name: 'SettingsPage', page: 'remote-access' })} />
        </View>
      </Section>
      <VoiceSection onModels={() => onOpen?.({ name: 'SettingsPage', page: 'voice-models' })} />
      <Section icon="activity" title={t('settings.general.diagnostics.section')} description={t('native.settings.diagnostics_description')}>
        <Fact label={t('settings.about.version')} value={version} />
        <Fact label={t('native.settings.transport')} value={transportWord(t, demo)} accessibilityLabel={`${t('native.settings.transport')}: ${transportWord(t, demo)}`} />
        <Fact label={t('native.settings.platform')} value={platform} />
        <Fact label={t('settings.appearance.theme.section')} value={current.theme} accessibilityLabel={`${t('settings.appearance.theme.section')}: ${current.theme}`} />
        <Fact label={t('settings.appearance.theme.interface_size')} value={`${current.appearance.interfaceSize}%`} />
      </Section>
    </ScrollView>
  );
}

function LanguageSection() {
  useTheme();
  const t = useT();
  const preference = useSyncExternalStore(subscribeLanguage, getPreference, getPreference);
  const options: { value: LanguagePreference; label: string }[] = [{ value: 'system', label: t('native.settings.language.system') }, ...LANGUAGES.map((l) => ({ value: l.code, label: l.name }))];
  return (
    <Section icon="globe" title={t('settings.language.section')} description={t('settings.language.description')}>
      <Setting label={t('settings.language.title')} hint={t('native.settings.language.system_hint')}>
        <Choice<LanguagePreference> label={t('settings.language.title')} options={options} value={preference} onChange={(next) => void chooseLanguage(languageStorage(), next)} />
      </Setting>
    </Section>
  );
}

/**
 * Agents: the desktop's Gentle AI page (persona, permissions, background helpers) is Gentle Shell's
 * configuration on that computer.
 */
function AgentsPage({ onBack }: { onBack?(): void }) {
  useTheme();
  const t = useT();
  return (
    <ScrollView style={common.screen} contentContainerStyle={styles.page}>
      <MachineDesktop>{(link, m) => <GentleAiSection link={link} machine={m.machine.name} />}</MachineDesktop>
      <Section
        icon="shield-check"
        title={t('native.settings.per_session')}
        description={t('native.settings.per_session_description')}
      >
        <View style={styles.actions}>
          <Button small icon="message-square" label={t('native.settings.back_to_sessions')} onPress={() => onBack?.()} />
        </View>
      </Section>
    </ScrollView>
  );
}

function ModelsPage({ onOpen }: { onOpen?: OpenScreen }) {
  useTheme();
  const t = useT();
  return (
    <ScrollView style={common.screen} contentContainerStyle={styles.page}>
      <MachineDesktop>
        {(link, m) => (
          <ProvidersSummary
            link={link}
            machine={m.machine.name}
            onProfiles={() => onOpen?.({ name: 'Profiles', machineId: m.machine.id })}
            onProviders={() => onOpen?.({ name: 'Providers', machineId: m.machine.id })}
          />
        )}
      </MachineDesktop>
      <Note tone="info">{t('native.settings.model_defaults_note')}</Note>
    </ScrollView>
  );
}

function UpdatesPage() {
  useTheme();
  const fleet = useFleet();
  return (
    <ScrollView style={common.screen} contentContainerStyle={styles.page}>
      {Platform.OS === 'android' ? <AppUpdateSection /> : null}
      <MachineDesktop>{(link, m) => <UpdatesSection link={link} machine={m.machine.name} machineId={m.machine.id} host={fleet.client(m.machine.id) ?? null} />}</MachineDesktop>
    </ScrollView>
  );
}

function AboutPage({ demo }: { demo: boolean }) {
  useTheme();
  const t = useT();
  const version = Constants.expoConfig?.version ?? t('session.view.unknown');
  const [sceneCheck, setSceneCheck] = useState(false);
  return (
    <View style={styles.fill}>
      <ScrollView style={common.screen} contentContainerStyle={styles.page}>
        <Section icon="info" title="Gentle Shell">
          <Pressable testID="about-version" accessible={false} onLongPress={() => setSceneCheck((on) => !on)}>
            <Fact label={t('settings.about.version')} value={version} />
          </Pressable>
        </Section>
        <Section icon={demo ? 'wifi-off' : 'server'} title={t('native.settings.transport')} description={demo ? t('native.settings.transport_demo') : t('native.settings.transport_native')}>
          <Fact label={t('native.settings.in_use')} value={transportWord(t, demo)} accessibilityLabel={`${t('native.settings.transport')}: ${transportWord(t, demo)}`} />
        </Section>
        <ThirdParty />
      </ScrollView>
      {sceneCheck ? <LazySceneCheck /> : null}
    </View>
  );
}

/**
 * about.rs `third_party_section`: what the app bundles keeps its own
 * license. The notices in full (xterm.js, its fit addon, Symbols Nerd Font
 * with its icon sets' licenses), then the app's direct dependencies.
 */
function ThirdParty() {
  useTheme();
  const t = useT();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Section icon="file-text" title={t('settings.about.third_party.section')} description={t('native.settings.third_party_description')}>
      {LICENSE_TEXTS.map((l) => (
        <View key={l.name}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${l.name}, ${l.license}`}
            accessibilityState={{ expanded: open === l.name }}
            onPress={() => setOpen(open === l.name ? null : l.name)}
            style={({ pressed }) => [styles.license, pressed && styles.pressed]}
          >
            <View style={styles.text}>
              <Text style={styles.label}>{l.name}</Text>
              <Text style={styles.detail}>{`${l.what} · ${l.license}`}</Text>
            </View>
            <Ico name={open === l.name ? 'chevron-down' : 'chevron-right'} color={colors.faint} size={14} />
          </Pressable>
          {open === l.name ? <Text style={styles.licenseText}>{l.text.trim()}</Text> : null}
        </View>
      ))}
      <Text style={[common.eyebrow, styles.subhead]}>{t('native.settings.voice_models.credits')}</Text>
      {MODEL_CREDITS.map(({ name, author, license, source }) => (
        <View key={name} style={styles.credit}>
          <Text style={styles.row}>{t('native.settings.voice_models.credit', { name, author })}</Text>
          <Text style={styles.detail}>{t('native.settings.voice_models.credit_detail', { license, source })}</Text>
        </View>
      ))}
      <Text style={[common.eyebrow, styles.subhead]}>{t('native.settings.nerd_font_sets')}</Text>
      {NERD_FONT_ICON_SETS.map((s) => (
        <Text key={s.name} accessibilityLabel={`${s.name} · ${s.license}, ${s.upstream}`} style={styles.row}>
          {`${s.name} · ${s.license}`}
          <Text style={styles.detail}>{`  ${s.version} · ${s.upstream}`}</Text>
        </Text>
      ))}
      <Text style={[common.eyebrow, styles.subhead]}>{t('settings.about.dependencies')}</Text>
      {DEPENDENCIES.map((d) => (
        <Text key={d.name} accessibilityLabel={`${d.name} ${d.version}, ${d.license}`} style={styles.row}>
          {`${d.name} ${d.version}`}
          <Text style={styles.detail}>{`  ${d.license}`}</Text>
        </Text>
      ))}
    </Section>
  );
}

function LazySceneCheck() {
  useTheme();
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { SceneCheck } = require('./SceneCheck') as typeof import('./SceneCheck');
  return <SceneCheck />;
}

function languageStorage(): KeyValueStorage {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return (require('../machines/asyncStorage') as typeof import('../machines/asyncStorage')).appStorage;
}

function transportWord(t: Translate, demo: boolean): string {
  return demo ? t('native.settings.demo_data') : t('native.settings.native_relay');
}

const styles = themed(() => StyleSheet.create({
  list: { padding: space.gap, gap: 2 },
  fill: { flex: 1 },
  category: { flexDirection: 'row', alignItems: 'center', gap: space.inset, minHeight: touch + 8, paddingHorizontal: space.inset, borderRadius: 8 },
  pressed: { backgroundColor: colors.surfaceHover },
  tile: { width: 32, height: 32, borderRadius: 8, backgroundColor: alpha(colors.accent, 0.12), alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, gap: 1 },
  label: { color: colors.fg, fontSize: type.body, fontWeight: '500' },
  detail: { color: colors.muted, fontSize: 12 },
  page: { padding: space.section, gap: space.section },
  actions: { flexDirection: 'row', gap: space.gap, marginTop: space.gap },
  license: { flexDirection: 'row', alignItems: 'center', gap: space.gap, minHeight: touch, paddingVertical: 4, borderRadius: 8 },
  licenseText: { color: colors.muted, fontSize: 11, fontFamily: type.monoFamily, lineHeight: 16, padding: space.gap, borderRadius: 8, backgroundColor: colors.well },
  credit: { paddingBottom: 4 },
  subhead: { marginTop: space.inset },
  row: { color: colors.fg, fontSize: 12.5, paddingVertical: 3 },
}));
