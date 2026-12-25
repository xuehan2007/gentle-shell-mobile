import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { BackHandler, Linking, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { useT } from '../i18n';
import { formatAddress, type Address } from '../machines/address';
import type { PairingAttempt, PairingEvents } from '../machines/fleet';
import { defaultDeviceName, describePairingFailure } from '../relay/pairing';
import { PairingStartError } from '../relay/transport';
import { field, island, palette, radius, space, touch, type, withAlpha } from '../theme';
import { useKeyboardLift } from '../ui/keyboard';
import { parseTunnel } from '../relay/switching';
import { parseMachineLink, type MachineLink } from './links';
import { themed, useTheme } from '../theme/store';

export interface ScanMachineScreenProps {
  onTunnel?(link: string): Promise<void>;
  onFound(address: Address): void;
  onClose(): void;
  error?: string | null;
  onPair(link: string, deviceName: string, events: PairingEvents): PairingAttempt;
}

const SAME_CODE_MS = 2500;

type Shown =
  | { kind: 'none' }
  | { kind: 'tunnel'; host: string; url: string }
  | { kind: 'confirm'; link: Extract<MachineLink, { kind: 'tailnet' }> }
  | { kind: 'pairing'; host: string; name: string }
  | { kind: 'pairingWait'; host: string; code: string | null }
  | { kind: 'pairingFailed'; host: string; message: string }
  | { kind: 'badPairing' }
  | { kind: 'unknown'; preview: string | null };

export function ScanMachineScreen({ onFound, onClose, error, onPair, onTunnel }: ScanMachineScreenProps) {
  useTheme();
  const t = useT();
  const insets = useContext(SafeAreaInsetsContext);
  const [permission, requestPermission] = useCameraPermissions();
  const [asked, setAsked] = useState(false);
  const [torch, setTorch] = useState(false);
  const [pasted, setPasted] = useState('');
  const [shown, setShown] = useState<Shown>({ kind: 'none' });
  const last = useRef<{ data: string; at: number } | null>(null);
  const paused = useRef(false);
  const pairLink = useRef<string | null>(null);
  const attempt = useRef<PairingAttempt | null>(null);
  const pairToken = useRef(0);

  useEffect(
    () => () => {
      pairToken.current++;
      attempt.current?.cancel();
    },
    [],
  );

  const request = useRef(requestPermission);

  // Asked once, when the screen opens; never before.
  useEffect(() => {
    let live = true;
    request
      .current()
      .catch(() => null)
      .finally(() => {
        if (live) setAsked(true);
      });
    return () => {
      live = false;
    };
  }, []);

  const blocking =
    shown.kind === 'tunnel' || shown.kind === 'confirm' || shown.kind === 'pairing' || shown.kind === 'pairingWait' || shown.kind === 'pairingFailed' || shown.kind === 'badPairing';

  const resume = useCallback(() => {
    pairLink.current = null;
    pairToken.current++;
    attempt.current?.cancel();
    attempt.current = null;
    paused.current = false;
    if (last.current) last.current = { data: last.current.data, at: Date.now() };
    setShown({ kind: 'none' });
  }, []);

  useEffect(() => {
    if (!blocking) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      resume();
      return true;
    });
    return () => sub.remove();
  }, [blocking, resume]);

  const take = useCallback((text: string): boolean => {
    const tunnel = parseTunnel(text);
    if (tunnel) {
      paused.current = true;
      setShown({ kind: 'tunnel', host: tunnel.host, url: 'https://' + tunnel.host + '/' + tunnel.prefix + '/' });
      return true;
    }
    const link = parseMachineLink(text);
    switch (link.kind) {
      case 'tailnet':
        paused.current = true;
        setShown({ kind: 'confirm', link });
        return false;
      case 'pairing':
        // Only the host: the code is a credential and is never shown.
        paused.current = true;
        pairLink.current = text.trim();
        setShown({ kind: 'pairing', host: link.host, name: defaultDeviceName() });
        return true;
      case 'unknown':
        if (link.reason === 'bad-pairing-link') {
          paused.current = true;
          setShown({ kind: 'badPairing' });
          return true;
        }
        setShown({ kind: 'unknown', preview: /[a-f0-9]{24}/i.test(text) ? null : link.preview });
        return false;
    }
  }, []);

  const pair = () => {
    const link = pairLink.current;
    if (shown.kind !== 'pairing' || link === null || !shown.name.trim()) return;
    const { host } = shown;
    pairLink.current = null;
    const token = ++pairToken.current;
    const live = () => pairToken.current === token;
    const failed = (message: string) => {
      attempt.current = null;
      setShown({ kind: 'pairingFailed', host, message });
    };
    setShown({ kind: 'pairingWait', host, code: null });
    try {
      attempt.current = onPair(link, shown.name.trim(), {
        onCode: (code) => {
          if (live()) setShown({ kind: 'pairingWait', host, code });
        },
        onPaired: () => {
          if (live()) attempt.current = null;
        },
        onFailed: (kind) => {
          if (live()) failed(describePairingFailure(kind, host));
        },
      });
    } catch (e) {
      if (live()) failed(describePairingFailure(e instanceof PairingStartError ? e.kind : 'failed', host));
    }
  };

  const scanned = useCallback(
    ({ type: format, data }: BarcodeScanningResult) => {
      if (paused.current || format !== 'qr' || typeof data !== 'string') return;
      const now = Date.now();
      const previous = last.current;
      last.current = { data, at: now };
      if (previous && previous.data === data && now - previous.at < SAME_CODE_MS) return;
      take(data);
    },
    [take],
  );

  const { lift: overlap, ref: keyboardBox, onLayout: measureBox } = useKeyboardLift();

  const usePasted = () => {
    paused.current = false;
    // A pairing link is a credential: it does not stay in view.
    if (take(pasted)) setPasted('');
  };

  const granted = permission?.granted === true;
  const refused = asked && !granted;

  return (
    <View
      ref={keyboardBox}
      onLayout={measureBox}
      testID="scan-root"
      style={[styles.root, { paddingTop: (insets?.top ?? 0) + space.gap, paddingBottom: Math.max(insets?.bottom ?? 0, overlap) + space.gap }]}
    >
      <View style={styles.header}>
        <Text style={styles.title} accessibilityRole="header">
          {t('native.discovery.scan_qr')}
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t('ui.close')} onPress={onClose} style={styles.headerButton} hitSlop={8}>
          <Text style={styles.headerButtonText}>{t('ui.close')}</Text>
        </Pressable>
      </View>

      <Text style={styles.rationale}>{t('native.discovery.rationale')}</Text>

      {granted ? (
        <View style={styles.viewfinder}>
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            enableTorch={torch}
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={blocking ? undefined : scanned}
          />
          <View pointerEvents="none" style={styles.frame} />
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel={t('native.discovery.torch')}
            accessibilityState={{ checked: torch }}
            onPress={() => setTorch((on) => !on)}
            style={[styles.torch, torch && styles.torchOn]}
          >
            <Text style={[styles.torchText, torch && styles.torchTextOn]}>{torch ? t('native.discovery.torch_on') : t('native.discovery.torch_off')}</Text>
          </Pressable>
        </View>
      ) : refused ? (
        <View style={styles.refused}>
          <Text style={styles.refusedTitle}>{t('native.discovery.camera_off')}</Text>
          <Text style={styles.body}>{t('native.discovery.camera_off_body')}</Text>
          <View style={styles.row}>
            {permission?.canAskAgain ? (
              <SheetButton label={t('native.discovery.allow_camera')} primary onPress={() => void requestPermission().catch(() => null)} />
            ) : null}
            <SheetButton label={t('native.discovery.open_settings')} onPress={() => void Linking.openSettings().catch(() => undefined)} />
          </View>
        </View>
      ) : (
        <View style={styles.viewfinder} />
      )}

      {error ? (
        <View style={styles.notice}>
          <Text style={styles.noticeTitle}>{t('native.discovery.not_added')}</Text>
          <Text accessibilityRole="alert" style={styles.body}>
            {error}
          </Text>
        </View>
      ) : null}

      {shown.kind === 'unknown' ? (
        <View style={styles.notice}>
          <Text style={styles.noticeTitle}>{t('native.discovery.not_address')}</Text>
          {shown.preview ? (
            <Text style={styles.preview} numberOfLines={3}>
              {shown.preview}
            </Text>
          ) : null}
        </View>
      ) : null}

      <View style={styles.paste}>
        <Text style={styles.label}>{t('native.discovery.paste')}</Text>
        <View style={styles.row}>
          <TextInput
            accessibilityLabel={t('native.discovery.paste')}
            value={pasted}
            onChangeText={setPasted}
            onSubmitEditing={usePasted}
            placeholder="tailscale://machine.tailnet.ts.net"
            placeholderTextColor={palette.faint}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="go"
            maxLength={4096}
            style={[field(), styles.input]}
          />
          <SheetButton label={t('native.discovery.use_link')} onPress={usePasted} disabled={pasted.trim() === ''} />
        </View>
      </View>

      {shown.kind === 'tunnel' ? (
        <Sheet>
          <Text style={styles.sheetTitle}>{t('native.machines.tunnel_title')}</Text>
          <Text style={styles.mono}>{shown.host}</Text>
          <Text style={styles.body}>{t('native.machines.confirm_tunnel')}</Text>
          <View style={styles.row}>
            <SheetButton label={t('session.dialogs.cancel')} onPress={resume} />
            <SheetButton label={t('files.viewer.save')} primary disabled={!onTunnel} onPress={() => {
              setShown({ kind: 'none' });
              void onTunnel?.(shown.url).finally(resume);
            }} />
          </View>
        </Sheet>
      ) : null}

      {shown.kind === 'confirm' ? (
        <Sheet>
          <Text style={styles.sheetTitle}>{t('native.discovery.add_title', { host: shown.link.host })}</Text>
          <Text style={styles.mono}>{`tailscale://${formatAddress(shown.link)}`}</Text>
          {shown.link.from === 'web' ? (
            <Text style={styles.body}>
              {t('native.discovery.web_address', { port: shown.link.port })}
            </Text>
          ) : null}
          <View style={styles.row}>
            <SheetButton label={t('session.dialogs.cancel')} onPress={resume} />
            <SheetButton
              label={t('settings.remote.machines.add')}
              primary
              onPress={() => {
                const { host, port } = shown.link;
                setShown({ kind: 'none' });
                onFound({ host, port });
              }}
            />
          </View>
        </Sheet>
      ) : null}

      {shown.kind === 'pairing' ? (
        <Sheet>
          <Text style={styles.sheetTitle}>{t('native.discovery.pairing_title', { host: shown.host })}</Text>
          <Text style={styles.body}>{t('native.discovery.pairing_body', { host: shown.host })}</Text>
          <Text style={styles.label}>{t('native.pairing.device_name')}</Text>
          <TextInput
            accessibilityLabel={t('native.pairing.device_name')}
            value={shown.name}
            onChangeText={(name) => setShown({ ...shown, name })}
            onSubmitEditing={pair}
            autoCorrect={false}
            maxLength={64}
            returnKeyType="go"
            style={[field(), styles.input]}
          />
          <View style={styles.row}>
            <SheetButton label={t('session.dialogs.cancel')} onPress={resume} />
            <SheetButton label={t('native.pairing.pair')} primary onPress={pair} disabled={shown.name.trim() === ''} />
          </View>
        </Sheet>
      ) : null}

      {shown.kind === 'pairingWait' ? (
        <Sheet>
          {shown.code === null ? (
            <Text style={styles.sheetTitle}>{t('native.pairing.connecting', { host: shown.host })}</Text>
          ) : (
            <>
              <Text style={styles.sheetTitle} accessibilityLiveRegion="polite">
                {t('native.pairing.confirm_code', { host: shown.host, code: shown.code })}
              </Text>
              <Text style={styles.body}>{t('native.pairing.waiting', { host: shown.host })}</Text>
            </>
          )}
          <View style={styles.row}>
            <SheetButton label={t('session.dialogs.cancel')} onPress={resume} />
          </View>
        </Sheet>
      ) : null}

      {shown.kind === 'pairingFailed' ? (
        <Sheet>
          <Text style={styles.sheetTitle}>{t('native.pairing.failed_title', { host: shown.host })}</Text>
          <Text accessibilityRole="alert" style={styles.body}>
            {shown.message}
          </Text>
          <View style={styles.row}>
            <SheetButton label={t('native.discovery.scan_again')} primary onPress={resume} />
          </View>
        </Sheet>
      ) : null}

      {shown.kind === 'badPairing' ? (
        <Sheet>
          <Text style={styles.sheetTitle}>{t('native.discovery.bad_pairing_title')}</Text>
          <Text style={styles.body}>{t('native.discovery.bad_pairing_body')}</Text>
          <View style={styles.row}>
            <SheetButton label={t('native.discovery.scan_again')} primary onPress={resume} />
          </View>
        </Sheet>
      ) : null}
    </View>
  );
}

function Sheet({ children }: { children: React.ReactNode }) {
  useTheme();
  return (
    <View style={styles.scrim}>
      <View style={[island(), styles.sheet]} accessibilityViewIsModal>
        {children}
      </View>
    </View>
  );
}

function SheetButton({
  label,
  onPress,
  primary,
  disabled,
}: {
  label: string;
  onPress(): void;
  primary?: boolean;
  disabled?: boolean;
}) {
  useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        primary ? styles.buttonPrimary : styles.buttonSecondary,
        (pressed || disabled) && styles.buttonDim,
      ]}
    >
      <Text style={[styles.buttonText, primary && styles.buttonTextPrimary]}>{label}</Text>
    </Pressable>
  );
}

const styles = themed(() => StyleSheet.create({
  root: { flex: 1, backgroundColor: palette.window, paddingHorizontal: space.section, gap: space.inset },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: touch },
  title: { color: palette.fg, fontSize: type.title, fontWeight: '600' },
  headerButton: { minHeight: touch, justifyContent: 'center', paddingHorizontal: space.gap },
  headerButtonText: { color: palette.accent, fontSize: type.body },
  rationale: { color: palette.muted, fontSize: type.tab, lineHeight: type.tab * type.lineHeight },
  viewfinder: {
    aspectRatio: 1,
    width: '100%',
    borderRadius: radius.card,
    overflow: 'hidden',
    backgroundColor: palette.well,
    borderWidth: 1,
    borderColor: palette.border,
  },
  frame: {
    position: 'absolute',
    top: '18%',
    left: '18%',
    right: '18%',
    bottom: '18%',
    borderRadius: radius.panel,
    borderWidth: 2,
    borderColor: palette.accent,
  },
  torch: {
    position: 'absolute',
    bottom: space.inset,
    alignSelf: 'center',
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: space.section,
    borderRadius: radius.pill,
    backgroundColor: withAlpha(palette.popover, 0.85),
    borderWidth: 1,
    borderColor: palette.borderStrong,
  },
  torchOn: { backgroundColor: palette.accent, borderColor: palette.accent },
  torchText: { color: palette.fg, fontSize: type.tab },
  torchTextOn: { color: palette.onAccent },
  refused: { gap: space.gap, padding: space.inset, borderRadius: radius.panel, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.border },
  refusedTitle: { color: palette.fg, fontSize: type.body, fontWeight: '600' },
  body: { color: palette.muted, fontSize: type.tab, lineHeight: type.tab * type.lineHeight },
  notice: { gap: 4, padding: space.inset, borderRadius: radius.panel, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.border },
  noticeTitle: { color: palette.warning, fontSize: type.tab, fontWeight: '600' },
  preview: { color: palette.fg, fontSize: type.mono, fontFamily: type.monoFamily },
  paste: { gap: space.gutter },
  label: { color: palette.faint, fontSize: type.group, textTransform: 'uppercase', letterSpacing: 0.6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.gap, flexWrap: 'wrap' },
  input: { flex: 1, minWidth: 160, color: palette.fg, fontSize: type.body },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: withAlpha(palette.backdrop, 0.55), justifyContent: 'flex-end', padding: space.inset },
  sheet: { padding: space.section, gap: space.inset },
  sheetTitle: { color: palette.fg, fontSize: type.title, fontWeight: '600' },
  mono: { color: palette.muted, fontSize: type.mono, fontFamily: type.monoFamily },
  button: { minHeight: 40, paddingHorizontal: space.section, borderRadius: radius.row, justifyContent: 'center', alignItems: 'center' },
  buttonPrimary: { backgroundColor: palette.accent },
  buttonSecondary: { backgroundColor: palette.raised, borderWidth: 1, borderColor: palette.border },
  buttonDim: { opacity: 0.6 },
  buttonText: { color: palette.fg, fontSize: type.body, fontWeight: '500' },
  buttonTextPrimary: { color: palette.onAccent },
}));
