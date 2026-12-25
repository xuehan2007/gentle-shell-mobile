import { memo, useContext, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useT } from '../../i18n';
import { Markdown } from '../../markdown/Markdown';
import { card, colors, withAlpha } from '../../theme';
import { formatDuration, formatHhmm } from '../display';
import { Glyph } from '../../theme/Glyph';
import { Appear } from '../../ui/motion';
import type { AssistantItem, CommandOutputItem, CustomItem, Item, NoticeTone, ShellItem, ToolItem } from '../types';
import { ThinkingContext, TurnContext } from './hooks';
import type { DisplayRow } from './layout';
import { RunLine } from './RunLine';
import { CustomRow, StepRow } from './StepRow';
import { GenUiCallRow, SurfaceStep, useSurfaceAt } from './SurfaceStep';
import { ThoughtRow } from './ThoughtRow';
import { UserBubble } from './UserBubble';
import { WorkingIndicator } from './WorkingIndicator';
import { themed, useTheme } from '../../theme/store';

export const Row = memo(function Row({ row, animate }: { row: DisplayRow; animate: boolean }) {
  useTheme();
  const body = row.kind === 'run' ? <RunLine items={row.items} open={row.open} /> : itemBody(row.item);
  if (!body) return null;
  return (
    <Appear enabled={animate} style={[styles.row, { paddingTop: row.pad }]}>
      {body}
    </Appear>
  );
});

function itemBody(item: Item) {
  switch (item.kind) {
    case 'user':
      return <UserBubble item={item} />;
    case 'assistant':
      return <AssistantColumn item={item} />;
    case 'tool':
    case 'shell':
    case 'custom':
      return <StepOrSurface item={item} />;
    case 'notice':
      return <NoticeCard tone={item.tone} text={item.text} />;
    case 'commandOutput':
      return <CommandOutputRow item={item} />;
    default:
      return null;
  }
}

function StepOrSurface({ item }: { item: ToolItem | ShellItem | CustomItem }) {
  useTheme();
  const surface = useSurfaceAt(item.key);
  if (surface && !surface.closed) return <SurfaceStep entry={surface} />;
  if (item.kind === 'tool' && item.name === 'gentle_ui') return <GenUiCallRow item={item} home={surface} />;
  return item.kind === 'custom' ? <CustomRow item={item} /> : <StepRow item={item} />;
}

function AssistantColumn({ item }: { item: AssistantItem }) {
  useTheme();
  const t = useT();
  const { startedAt } = useContext(TurnContext);
  const showThinking = useContext(ThinkingContext);
  let live = -1;
  if (item.streaming) for (let i = item.blocks.length - 1; i >= 0 && live < 0; i--) if (item.blocks[i].type !== 'pending') live = i;
  let thinkingLive = false;
  let afterThought = false;
  const parts: ReactNode[] = [];
  item.blocks.forEach((block, i) => {
    if (block.type === 'text') {
      if (item.streaming || !block.text.trim()) return;
      parts.push(
        <View key={i} style={afterThought ? styles.afterThought : null}>
          <Markdown text={block.text} />
        </View>,
      );
      afterThought = false;
    } else if (block.type === 'thinking' && showThinking && block.text.trim()) {
      const isLive = item.streaming && i === live;
      thinkingLive ||= isLive;
      afterThought = true;
      parts.push(<ThoughtRow key={i} id={`${item.key}/thinking-${i}`} text={block.text} live={isLive} />);
    }
  });
  return (
    <View style={styles.column}>
      {item.streaming ? <View style={styles.petal} /> : null}
      {parts}
      {item.streaming && !thinkingLive ? <WorkingIndicator label={t('session.view.working')} since={startedAt} /> : null}
      {item.error ? <NoticeCard tone="bad" text={item.error} /> : null}
      {item.stats && hasText(item) ? (
        <Text style={styles.stats}>{`${item.stamp != null ? `${formatHhmm(item.stamp)} · ` : ''}${formatDuration(item.stats.durationMs)} · ${item.stats.tokPerSec.toFixed(1)} tok/s`}</Text>
      ) : null}
    </View>
  );
}

/** Whether the answer has text of its own: stats show only under the final answer, not a thought or tool call. */
function hasText(item: AssistantItem): boolean {
  return item.blocks.some((b) => b.type === 'text' && b.text.trim().length > 0);
}

const NOTICE = themed(() => ({
  info: { glyph: 'info', color: colors.muted },
  warn: { glyph: 'triangle-alert', color: colors.warning },
  bad: { glyph: 'circle-x', color: colors.danger },
} as const));

export function NoticeCard({ tone, text }: { tone: NoticeTone; text: string }) {
  useTheme();
  const look = NOTICE[tone];
  return (
    <View accessibilityRole={tone === 'info' ? 'text' : 'alert'} style={[styles.notice, tone !== 'info' && { borderColor: `${look.color}59` }]}>
      <View style={styles.noticeIcon}>
        <Glyph name={look.glyph} color={look.color} size={12} />
      </View>
      <Text style={[styles.noticeText, { color: look.color }]}>{text}</Text>
    </View>
  );
}

function CommandOutputRow({ item }: { item: CommandOutputItem }) {
  useTheme();
  return (
    <View style={[card(), styles.command]}>
      <Text style={styles.commandName}>{item.command}</Text>
      {item.notices.map((n, i) => (
        <Text key={i} style={[styles.noticeText, { color: NOTICE[n.tone].color }]}>
          {n.text}
        </Text>
      ))}
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  row: { paddingHorizontal: 12 },
  column: { gap: 12 },
  stats: { color: colors.faint, fontFamily: 'monospace', fontSize: 10.5 },
  afterThought: { paddingTop: 8 },
  petal: { position: 'absolute', left: -8, top: 2, bottom: 0, width: 2, borderRadius: 1, backgroundColor: withAlpha(colors.accent, 0.75) },
  notice: { ...card(), flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingHorizontal: 12, paddingVertical: 8 },
  noticeIcon: { paddingTop: 2 },
  noticeText: { flex: 1, minWidth: 0, fontSize: 12, lineHeight: 18 },
  command: { gap: 4, paddingHorizontal: 12, paddingVertical: 8 },
  commandName: { color: colors.fg, fontFamily: 'monospace', fontSize: 12 },
}));
