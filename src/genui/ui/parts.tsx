import { createContext, useCallback, useContext, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { t, type TextKey } from '../../i18n';
import { alpha, colors, mix, radius, space, type } from '../../theme';
import { Icon } from '../../ui/Icon';
import type { GenUiEvent, OnEvent } from '../events';
import { appIcon } from '../palette';
import { themed, useTheme } from '../../theme/store';

export function GenIcon({ name, tint = colors.muted, size = 14 }: { name: unknown; tint?: string; size?: number }) {
  useTheme();
  const icon = appIcon(name);
  if (icon) {
    return (
      <View testID="genui-icon" accessible={false}>
        <Icon name={icon} color={tint} size={size} />
      </View>
    );
  }
  return (
    <View testID="genui-glyph" style={[styles.glyphBox, { width: size, height: size }]}>
      <View style={[styles.glyph, { width: size * 0.42, height: size * 0.42, borderColor: tint }]} />
    </View>
  );
}

export type SurfaceSendState = { state: 'idle' } | { state: 'sending' } | { state: 'waiting' } | { state: 'failed'; error: string };

export const ManagedSend = createContext<SurfaceSendState | null>(null);

export function useSend(onEvent: OnEvent | undefined, frame: TextKey | null = 'native.genui.not_sent') {
  const managed = useContext(ManagedSend);
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState('');
  const busy = useRef(false);
  const managedBusy = managed?.state === 'sending' || managed?.state === 'waiting';
  const send = useCallback(
    async (event: GenUiEvent): Promise<boolean> => {
      if (!onEvent) return false;
      if (managed) {
        if (managedBusy) return false;
        try {
          await onEvent(event);
        } catch {
        }
        return true;
      }
      if (busy.current) return false;
      busy.current = true;
      setState('sending');
      setError('');
      try {
        await onEvent(event);
        setState('sent');
        return true;
      } catch (err) {
        busy.current = false;
        const message = err instanceof Error ? err.message : String(err);
        setError(frame ? t(frame, { error: message }) : message);
        setState('idle');
        return false;
      }
    },
    [onEvent, frame, managed, managedBusy],
  );
  if (managed) return { live: !!onEvent, waiting: managedBusy, sent: managed.state === 'waiting', error: '', send };
  return { live: !!onEvent, waiting: state !== 'idle', sent: state === 'sent', error, send };
}

export function ErrorText({ text }: { text: string }) {
  useTheme();
  if (!text) return null;
  return (
    <Text style={styles.error} accessibilityRole="alert">
      {text}
    </Text>
  );
}

export function Chip({ text, tint = colors.muted, label }: { text: string; tint?: string; label?: string }) {
  useTheme();
  return (
    <View style={[styles.chip, { borderColor: alpha(tint, 0.3), backgroundColor: mix(tint, colors.surface, 0.12) }]} accessibilityLabel={label}>
      <Text style={[styles.chipText, { color: tint }]} numberOfLines={1}>
        {text}
      </Text>
    </View>
  );
}

export function SmallButton({
  label,
  onPress,
  disabled,
  pressed,
  tint,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  pressed?: boolean;
  tint?: string;
  accessibilityLabel?: string;
}) {
  useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled, selected: !!pressed }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed: down }) => [
        styles.small,
        pressed && tint ? { borderColor: alpha(tint, 0.55) } : null,
        down && { backgroundColor: colors.raised },
        disabled && styles.disabled,
      ]}
    >
      <Text style={[styles.smallText, pressed && tint ? { color: tint } : null]}>{label}</Text>
    </Pressable>
  );
}

export const styles = themed(() => StyleSheet.create({
  glyphBox: { alignItems: 'center', justifyContent: 'center' },
  glyph: { borderRadius: 2, borderWidth: 1.5, transform: [{ rotate: '45deg' }] },
  error: { color: colors.error, fontSize: type.tab },
  meta: { color: colors.muted, fontSize: type.meta },
  help: { color: colors.muted, fontSize: type.meta, lineHeight: type.meta * 1.45 },
  chip: { alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 1, borderRadius: radius.pill, borderWidth: 1 },
  chipText: { fontSize: type.meta },
  small: {
    alignSelf: 'flex-start',
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: space.inset,
    borderRadius: radius.row,
    borderWidth: 1,
    borderColor: colors.edge,
    backgroundColor: colors.hover,
  },
  smallText: { color: colors.fg, fontSize: type.tab, fontWeight: '600' },
  disabled: { opacity: 0.5 },
}));
