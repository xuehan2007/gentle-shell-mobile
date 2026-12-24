import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { DeepLinkAdd } from './discovery/DeepLinkAdd';
import { HtmlRendererProvider } from './genui';
import { appStorage } from './machines/asyncStorage';
import type { Fleet } from './machines/fleet';
import { RootNavigator } from './navigation/RootNavigator';
import { getTransport } from './relay/index';
import { boot, type Ready } from './state/boot';
import { FleetProvider } from './state/FleetContext';
import { TabsProvider } from './state/TabsContext';
import { colors } from './theme';
import { statusBarStyle } from './theme/appearance';
import { appHtmlRenderer } from './ui/SandboxedHtml';
import { useTheme } from './theme/store';

export function AppRoot() {
  useTheme();
  const [ready, setReady] = useState<Ready | null>(null);
  useEffect(() => {
    let live = true;
    let started: Fleet | null = null;
    boot({ transport: getTransport(), storage: appStorage }).then((r) => {
      started = r.fleet;
      if (live) setReady(r);
      else r.fleet.stop();
    });
    return () => {
      live = false;
      started?.stop();
    };
  }, []);
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
    <SafeAreaProvider>
      <StatusBar style={statusBarStyle()} />
      {ready ? (
        <FleetProvider fleet={ready.fleet} tunnel={ready.tunnel}>
          <TabsProvider store={ready.tabs}>
            <HtmlRendererProvider value={appHtmlRenderer}>
              <View style={{ flex: 1 }}>
                <RootNavigator demo={ready.demo} />
                {/* gentlemobile://add?address=…: always asks first. */}
                <DeepLinkAdd />
              </View>
            </HtmlRendererProvider>
          </TabsProvider>
        </FleetProvider>
      ) : (
        <View style={{ flex: 1, backgroundColor: colors.window }} />
      )}
    </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
