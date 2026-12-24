import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useT } from '../../i18n';
import { colors, type, withAlpha } from '../../theme';
import { Glyph } from '../../theme/Glyph';
import { Separator } from '../../theme/live';
import { clock, oneLine } from '../display';
import { useNow } from './hooks';
import { themed, useTheme } from '../../theme/store';


export interface ActivityLineProps {
  working: boolean;
  stopping: boolean;
  startedAt: number | null;
  /** Live output speed of the streaming answer, when one is streaming. */
  rate?: number | null;
  phase: string | null;
  tool: string | null;
  queued: number;
  status?: ReactNode;
  collapse?: boolean;
  onSendNow?(): void;
}

export const TINY = 420;

export function ActivityLine({ working, stopping, startedAt, rate = null, phase, tool, queued, status, collapse = false, onSendNow }: ActivityLineProps) {
  useTheme();
  const t = useT();
  const now = useNow(1000, working && startedAt != null);
  if (!working && !queued && !status) return null;
  const word = stopping ? t('session.activity.stopping') : phase ? `${phase}…` : t('session.activity.working');
  return (
    <View testID="activity-row" style={styles.line}>
      <View style={styles.left}>
        {working ? (
          <>
            {startedAt != null && now ? <Text style={styles.clock}>{clock(now - startedAt)}</Text> : null}
            {rate != null ? <Text style={styles.clock}>{`${rate.toFixed(1)} tok/s`}</Text> : null}
            <Separator />
            <Text numberOfLines={1} style={[styles.phase, stopping && { color: colors.muted }]}>{`✿ ${word}`}</Text>
            {tool ? (
              <Text numberOfLines={1} style={styles.tool}>
                {tool}
              </Text>
            ) : null}
          </>
        ) : null}
      </View>
      <View style={styles.right}>
        {status}
        {queued ? (
          <>
            <Text style={styles.queued}>{`${queued} ${t.n('session.activity.queued', queued)}`}</Text>
            {working && !stopping && onSendNow ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('session.activity.send_now')}
                accessibilityHint={t('session.activity.send_now_hint')}
                onPress={onSendNow}
                hitSlop={8}
                style={({ pressed }) => [styles.sendNow, pressed && styles.pressed]}
              >
                <Glyph name="arrow-up" color={colors.muted} size={12} />
                {collapse ? null : <Text style={styles.sendNowText}>{t('session.activity.send_now')}</Text>}
              </Pressable>
            ) : null}
          </>
        ) : null}
      </View>
    </View>
  );
}

export function QueueRows({ queue, disabled, collapse = false, onEdit }: { queue: readonly string[]; disabled: boolean; collapse?: boolean; onEdit(index: number): void }) {
  useTheme();
  const t = useT();
  if (!queue.length) return null;
  const hint = t('session.activity.edit_queued_hint');
  return (
    <ScrollView style={styles.queue} accessibilityLabel={t('native.conversation.queued_messages')} nestedScrollEnabled>
      {queue.map((text, i) => (
        <Pressable
          key={i}
          accessibilityRole="button"
          accessibilityLabel={t('native.conversation.queued_row', { text: oneLine(text), edit: t('session.activity.edit_queued') })}
          accessibilityHint={disabled ? undefined : hint}
          disabled={disabled}
          onPress={() => onEdit(i)}
          style={({ pressed }) => [styles.queueRow, pressed && styles.pressed]}
        >
          <Text numberOfLines={1} style={styles.queueText}>
            {oneLine(text)}
          </Text>
          {!disabled ? (
            <View style={styles.edit}>
              <Glyph name="pencil" color={colors.faint} size={12} />
              {collapse ? null : <Text style={styles.editText}>{t('session.activity.edit_queued')}</Text>}
            </View>
          ) : null}
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = themed(() => StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: 12, height: 24, paddingHorizontal: 4, overflow: 'hidden' },
  left: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8, overflow: 'hidden' },
  right: { flexDirection: 'row', alignItems: 'center', gap: 2, flexShrink: 0 },
  clock: { color: colors.muted, fontFamily: type.monoFamily, fontSize: 11 },
  phase: { color: colors.petal, fontSize: 11, flexShrink: 0 },
  tool: { flexShrink: 1, minWidth: 0, color: colors.muted, fontSize: 11 },
  queued: {
    overflow: 'hidden',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    borderWidth: 1,
    fontSize: 10.5,
    color: colors.warning,
    backgroundColor: withAlpha(colors.warning, 0.12),
    borderColor: withAlpha(colors.warning, 0.22),
  },
  sendNow: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 24, paddingHorizontal: 6, borderRadius: 6 },
  sendNowText: { color: colors.muted, fontSize: 11 },
  pressed: { backgroundColor: colors.surfaceHover },
  queue: { maxHeight: 4 * 22, paddingHorizontal: 4 },
  queueRow: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 22, paddingHorizontal: 8, borderRadius: 6 },
  queueText: { flex: 1, minWidth: 0, color: colors.muted, fontSize: 12 },
  edit: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  editText: { color: colors.faint, fontSize: 12 },
}));
