import { DarkTheme, DefaultTheme, NavigationContainer, type Theme } from '@react-navigation/native';
import { createNativeStackNavigator, type NativeStackScreenProps } from '@react-navigation/native-stack';
import { useContext } from 'react';

import { useT } from '../i18n';
import { BotScreen } from '../bots/ui/BotScreen';
import { AddMachineScanner } from '../discovery/AddMachineScanner';
import { BotsScreen } from '../bots/ui/BotsScreen';
import { basename } from '../conversation/ui/format';
import { FileViewer } from '../files/ui/FileViewer';
import { FilesScreen } from '../files/ui/FilesScreen';
import { GitScreen } from '../git/ui/GitScreen';
import { MemoryScreen } from '../memory/ui/MemoryScreen';
import { ProfilesScreen } from '../profiles/ProfilesScreen';
import { ProvidersScreen } from '../providers/ProvidersScreen';
import { SettingsPageScreen } from '../screens/SettingsScreen';
import { categoryOf, type SettingsPageId } from '../screens/settingsPages';
import type { OpenScreen, ScreenRoute } from '../shell/routes';
import { Shell } from '../shell/Shell';
import { DemoContext, useTabs } from '../state/TabsContext';
import { TerminalScreen } from '../terminal/ui/TerminalScreen';
import { TerminalsScreen } from '../terminal/ui/TerminalsScreen';
import { colors, type } from '../theme';
import { current } from '../theme/appearance';
import { opaque } from '../theme/colors';
import { useTheme } from '../theme/store';
import { SheetHost } from '../ui/SheetHost';

export type RootParams = {
  Shell: undefined;
  Terminals: { machineId: string; cwd?: string };
  Terminal: { machineId: string; terminal?: string; cwd?: string };
  Files: { machineId: string; path?: string };
  File: { machineId: string; path: string };
  Git: { machineId: string; cwd?: string };
  Bots: { machineId: string };
  Bot: { machineId: string; botId: string };
  Memory: { machineId: string; cwd?: string };
  SettingsPage: { page: SettingsPageId };
  ScanMachine: undefined;
  Profiles: { machineId?: string; sessionId?: string } | undefined;
  Providers: { machineId?: string } | undefined;
};

const Stack = createNativeStackNavigator<RootParams>();

export function navigationTheme(): Theme {
  const base = current.light ? DefaultTheme : DarkTheme;
  return {
    ...base,
    dark: !current.light,
    colors: {
      ...base.colors,
      primary: colors.accent,
      background: colors.ground,
      card: opaque(colors.window),
      text: colors.fg,
      border: colors.border,
      notification: colors.warning,
    },
  };
}

export function stackOptions() {
  return {
    headerStyle: { backgroundColor: opaque(colors.window) },
    headerTintColor: colors.fg,
    headerTitleStyle: { fontSize: type.body, fontWeight: '600' as const },
    headerShadowVisible: false,
    contentStyle: { backgroundColor: colors.ground },
    animation: 'slide_from_right' as const,
  };
}

function ShellScreen({ navigation }: NativeStackScreenProps<RootParams, 'Shell'>) {
  useTheme();
  const open = (route: ScreenRoute) => {
    const { name, ...params } = route;
    (navigation.navigate as (name: string, params?: object) => void)(name, Object.keys(params).length ? params : undefined);
  };
  return <Shell onScreen={open} isFocused={navigation.isFocused} />;
}

export function RootNavigator({ demo }: { demo: boolean }) {
  useTheme();
  const t = useT();
  const tabs = useTabs();
  return (
    <DemoContext.Provider value={demo}>
      <SheetHost>
      <NavigationContainer theme={navigationTheme()}>
        <Stack.Navigator screenOptions={stackOptions()}>
          <Stack.Screen name="Shell" component={ShellScreen} options={{ headerShown: false }} />
          <Stack.Screen name="Terminals" options={{ title: t('native.nav.terminals') }}>
            {({ route, navigation }) => (
              <TerminalsScreen
                machineId={route.params.machineId}
                cwd={route.params.cwd}
                onOpen={(terminal, cwd) => navigation.navigate('Terminal', { machineId: route.params.machineId, terminal, cwd })}
              />
            )}
          </Stack.Screen>
          <Stack.Screen name="Terminal" options={{ title: t('workspace.pane_kind.terminal') }}>
            {({ route }) => <TerminalScreen machineId={route.params.machineId} terminal={route.params.terminal} cwd={route.params.cwd} />}
          </Stack.Screen>
          <Stack.Screen name="Files" options={{ title: t('palette.commands.files') }}>
            {({ route, navigation }) => (
              <FilesScreen machineId={route.params.machineId} path={route.params.path} onOpenFile={(path) => navigation.navigate('File', { machineId: route.params.machineId, path })} />
            )}
          </Stack.Screen>
          <Stack.Screen name="File" options={({ route }) => ({ title: basename(route.params.path) || t('workspace.pane_kind.file') })}>
            {({ route }) => <FileViewer machineId={route.params.machineId} path={route.params.path} />}
          </Stack.Screen>
          <Stack.Screen name="Git" options={{ title: t('palette.commands.git') }}>
            {({ route }) => <GitScreen machineId={route.params.machineId} cwd={route.params.cwd} />}
          </Stack.Screen>
          <Stack.Screen name="Bots" options={{ title: t('bots.title') }}>
            {({ route, navigation }) => <BotsScreen machineId={route.params.machineId} onOpenBot={(botId) => navigation.navigate('Bot', { machineId: route.params.machineId, botId })} />}
          </Stack.Screen>
          <Stack.Screen name="Bot" options={{ title: t('workspace.badge.icon.bot') }}>
            {({ route, navigation }) => (
              <BotScreen
                machineId={route.params.machineId}
                botId={route.params.botId}
                onDeleted={() => navigation.goBack()}
                onOpenSession={(sessionId) => {
                  tabs.open({ machineId: route.params.machineId, sessionId, title: '' });
                  navigation.popToTop();
                }}
              />
            )}
          </Stack.Screen>
          <Stack.Screen name="Memory" options={{ title: t('palette.commands.memory') }}>
            {({ route }) => <MemoryScreen machineId={route.params.machineId} cwd={route.params.cwd} />}
          </Stack.Screen>
          <Stack.Screen name="SettingsPage" options={({ route }) => ({ title: categoryOf(route.params.page).label })}>
            {({ route, navigation }) => (
              <SettingsPage
                page={route.params.page}
                onOpen={(screen) => {
                  const { name, ...params } = screen;
                  (navigation.navigate as (name: string, params?: object) => void)(name, Object.keys(params).length ? params : undefined);
                }}
                onBack={() => navigation.popToTop()}
              />
            )}
          </Stack.Screen>
          <Stack.Screen name="Profiles" options={{ title: t('settings.models.profiles') }}>
            {({ route }) => <ProfilesScreen machineId={route.params?.machineId} sessionId={route.params?.sessionId} />}
          </Stack.Screen>
          <Stack.Screen name="Providers" options={{ title: t('providers.title') }}>
            {({ route }) => <ProvidersScreen machineId={route.params?.machineId} />}
          </Stack.Screen>
          <Stack.Screen name="ScanMachine" options={{ headerShown: false }}>
            {({ navigation }) => <AddMachineScanner onClose={() => navigation.goBack()} />}
          </Stack.Screen>
        </Stack.Navigator>
      </NavigationContainer>
      </SheetHost>
    </DemoContext.Provider>
  );
}

function SettingsPage({ page, onOpen, onBack }: { page: SettingsPageId; onOpen: OpenScreen; onBack(): void }) {
  useTheme();
  return <SettingsPageScreen page={page} demo={useContext(DemoContext)} onOpen={onOpen} onBack={onBack} />;
}
