import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useT } from '../../i18n';
import { Markdown } from '../../markdown/Markdown';
import { colors, radius } from '../../theme';
import { Glyph } from '../../theme/Glyph';
import { foldMessage } from '../display';
import type { TranscriptImage, UserItem } from '../types';
import { useExpanded } from './hooks';
import { TranscriptPicture } from './RefImage';
import { themed, useTheme } from '../../theme/store';


export function UserBubble({ item }: { item: UserItem }) {
  useTheme();
  const t = useT();
  const [open, toggle] = useExpanded(`${item.key}/fold`);
  const folded = useMemo(() => foldMessage(item.text), [item.text]);
  const shown = folded && !open ? folded.head : item.text;
  const toggleLabel = folded ? (open ? t('session.cards.show_less') : `${folded.hidden} ${t('session.cards.more_lines')}`) : '';
  return (
    <View style={styles.line}>
      <View style={styles.bubble}>
        {item.images.length ? <Tiles images={item.images} /> : null}
        {shown.trim() ? <Markdown text={shown} /> : null}
        {folded ? (
          <Pressable accessibilityRole="button" accessibilityLabel={toggleLabel} accessibilityState={{ expanded: open }} onPress={toggle} hitSlop={8} style={styles.toggle}>
            <Text style={styles.toggleText}>{toggleLabel}</Text>
            <Glyph name={open ? 'chevron-up' : 'chevron-down'} color={colors.muted} size={12} />
          </Pressable>
        ) : null}
      </View>
      {item.sentAt != null ? <Text style={styles.sent}>{hhmm(item.sentAt)}</Text> : null}
    </View>
  );
}

/** HH:MM in the phone's own time for a Unix-ms timestamp. */
function hhmm(ms: number): string {
  const d = new Date(ms);
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

function Tiles({ images }: { images: TranscriptImage[] }) {
  useTheme();
  const t = useT();
  return (
    <View style={styles.tiles} accessibilityLabel={t('native.conversation.images')}>
      {images.map((img, i) => (
        <View key={i} style={styles.tile}>
          <TranscriptPicture image={img} label={t('native.conversation.image_n', { n: i + 1 })} style={styles.image} placeholder={[styles.image, styles.ref]} />
          <Text style={styles.badge}>{`#${i + 1}`}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  line: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'flex-end', gap: 6 },
  sent: { color: colors.faint, fontSize: 10, fontFamily: 'monospace' },
  bubble: { maxWidth: '85%', minWidth: 0, gap: 8, paddingHorizontal: 16, paddingVertical: 10, borderRadius: radius.card, backgroundColor: colors.raised },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', marginTop: -4, paddingVertical: 2 },
  toggleText: { color: colors.muted, fontSize: 11 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { width: 160, height: 120 },
  image: { width: 160, height: 120, borderRadius: 8, backgroundColor: colors.well, borderWidth: 1, borderColor: colors.borderStrong, resizeMode: 'cover' },
  ref: { alignItems: 'center', justifyContent: 'center' },
  badge: {
    position: 'absolute',
    left: 3,
    bottom: 3,
    paddingHorizontal: 4,
    borderRadius: 4,
    overflow: 'hidden',
    fontFamily: 'monospace',
    fontSize: 10,
    color: colors.info,
    backgroundColor: colors.well,
  },
}));
