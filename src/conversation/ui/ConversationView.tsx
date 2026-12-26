import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { useT } from '../../i18n';
import { composerBar, statusIcons, type ChipKind } from '../../controls/chips';
import { composerControls } from '../../controls/ComposerControls';
import { ControlSheet } from '../../controls/ControlSheet';
import { ReviewConfirm } from '../../controls/ReviewConfirm';
import { StatusIcons } from '../../controls/StatusIcons';
import { TODO_BAND, TodoIsland } from '../../controls/TodoIsland';
import { useSessionControls } from '../../controls/useSessionControls';
import { card, colors, radius, space, type } from '../../theme';
import { Notice } from '../../ui/common';
import { useKeyboardLift } from '../../ui/keyboard';
import { Spinner } from '../../ui/motion';
import { activityOf } from '../activity';
import { draftKey, type DraftStore } from '../drafts';
import type { ConversationRelay } from '../relayPort';
import { planProgress, selectPlan } from '../plan';
import { liveTokPerSec } from '../transcript';
import { selectSurfaces, SurfaceSends } from '../surfaces';
import type { AnswerPayload } from '../types';
import { ActivityLine, QueueRows, TINY } from './ActivityLine';
import { appDrafts } from './appDrafts';
import { Composer, type ComposerInput } from './Composer';
import type { ComposerDraft } from './composer/draft';
import { Header, type ConversationState } from './Header';
import { Expanded, ExpandedContext, ThoughtClock, ThoughtClockContext, TurnContext, useConversation, useDraftsLoaded, useLiveSession, useNow, usePromptQueue, useRelayState } from './hooks';
import type { PickedImage } from './images';
import { QuestionDialog } from './QuestionDialog';
import { ImageFetchContext, ImageFetches } from './RefImage';
import { SurfaceBoard, SurfacesContext } from './SurfaceStep';
import { TranscriptList } from './TranscriptList';
import { useStyle } from '../../theme/appearance';
import { LINE_ROOM, TodoAbove, TodoChip, TodoDrawer, TodoNotices, TodoOver, TodoRing } from './TodoViews';
import { setBrief } from './todoBriefs';
import { themed, useTheme } from '../../theme/store';

export interface ConversationViewProps {
  relay: ConversationRelay;
  sessionId: string;
  title: string;
  machineName: string;
  cwd?: string;
  sessionError?: string;
  machineId?: string;
  drafts?: DraftStore<PickedImage>;
  underTabStrip?: boolean;
  tabKey?: string;
  onBack: () => void;
}

export function ConversationView({ relay, sessionId, title, machineName, sessionError, machineId, drafts, underTabStrip = false, tabKey, onBack }: ConversationViewProps) {
  useTheme();
  const t = useT();
  const { session, view } = useConversation(relay, sessionId);
  const connection = useRelayState(relay);
  const live = useLiveSession(relay, sessionId);
  const [store] = useState(() => drafts ?? appDrafts());
  const draftsLoaded = useDraftsLoaded(store);
  const machineKey = machineId ?? (relay.host ? `${relay.host}:${relay.port ?? ''}` : machineName);
  const key = draftKey(machineKey, sessionId);
  const draft = draftsLoaded ? store.get(key) : null;
  const onDraft = useCallback((text: string, images: PickedImage[]) => store.set(key, text, images), [store, key]);
  useEffect(() => () => void store.flush(), [store, key]);
  const [expanded] = useState(() => new Expanded());
  const [thoughts] = useState(() => new ThoughtClock());
  const { transcript, status } = view;
  const { agent, questions } = transcript;
  const { controls, state: controlsState } = useSessionControls(session, view);
  // The chips' and icons' labels are in the active language: a new language makes them again.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const bar = useMemo(() => composerBar(controlsState, agent), [controlsState, agent, t]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const icons = useMemo(() => statusIcons(controlsState), [controlsState, t]);
  const [sheet, setSheet] = useState<ChipKind | null>(null);
  const input = useRef<ComposerInput | null>(null);
  const composerDraft = useRef<ComposerDraft | null>(null);
  // The keyboard was up when a sheet took it down: the composer gets its focus back when the sheet closes.
  const refocus = useRef(false);
  const openSheet = useCallback((kind: ChipKind) => {
    refocus.current ||= Keyboard.isVisible();
    Keyboard.dismiss();
    setSheet(kind);
  }, []);
  const closeSheet = useCallback(() => {
    setSheet(null);
    if (refocus.current) input.current?.focus();
    refocus.current = false;
  }, []);
  // A control that went away (refused) takes its sheet with it.
  const offered = sheet && (sheet === 'model' ? bar.model : sheet === 'effort' ? bar.effort : sheet === 'context' ? bar.context : sheet === 'usage' ? bar.cost : icons.some((i) => i.kind === sheet));
  const shownSheet = offered ? sheet : null;
  const pieces = useMemo(() => composerControls(bar, openSheet), [bar, openSheet]);

  const ended = status === 'ended';
  const offline = connection !== 'connected';
  const waits = questions.some((q) => q.state !== 'answered');
  const working = agent.working && !ended;
  const state: ConversationState = ended
    ? 'ended'
    : status === 'reconnecting'
      ? 'reconnecting'
      : !transcript.loaded
        ? 'loading'
        : live?.state === 'error' || sessionError
          ? 'error'
          : waits
            ? 'needs'
            : working
              ? 'working'
              : 'open';

  const bottom = useContext(SafeAreaInsetsContext)?.bottom ?? 0;
  // Measured on the outer frame, which never depends on the lift; the column inside takes the lift.
  const { style: lift, ref: frameRef, onLayout: onFrameLayout } = useKeyboardLift({ animate: { padding: bottom } });

  const [board] = useState(() => new SurfaceBoard());
  const sends = useMemo(() => new SurfaceSends((text) => session.runExtensionCommand(text)), [session]);
  const surfaces = useMemo(() => selectSurfaces(transcript.items), [transcript.items]);
  const ask = useCallback((text: string) => {
    composerDraft.current?.insert(text);
    input.current?.focus();
  }, []);
  const surfacesValue = useMemo(() => ({ board, sends, ask: ended ? undefined : ask }), [board, sends, ask, ended]);
  useLayoutEffect(() => {
    board.set(surfaces);
    sends.versions(new Map(surfaces.map((s) => [s.id, s.version])));
  }, [board, sends, surfaces]);
  useEffect(() => {
    const offOutcome = session.onSurfaceOutcome((outcome) => sends.outcome(outcome));
    const offView = session.subscribe((now) => {
      if (now.status !== 'live') sends.detached();
    });
    return () => {
      offOutcome();
      offView();
      sends.dispose();
    };
  }, [session, sends]);

  const now = useNow(1000, working);
  const rate = liveTokPerSec(transcript, now || Date.now());
  const turn = useMemo(() => ({ startedAt: agent.startedAt, rate }), [agent.startedAt, rate]);
  const activity = useMemo(() => activityOf(transcript.items), [transcript.items]);
  const plan = useMemo(() => selectPlan(transcript.items), [transcript.items]);
  const planned = (plan?.length ?? 0) > 0;
  const { todoStyle } = useStyle();
  const look = todoStyle === 'panel' ? 'island' : todoStyle;
  const [todoOpen, setTodoOpen] = useState(false);
  const toggleTodo = useCallback(() => setTodoOpen((now) => !now), []);
  useEffect(() => {
    if (!tabKey) return;
    if (!plan?.length) return setBrief(tabKey, null);
    const { done, total, blocked } = planProgress(plan);
    setBrief(tabKey, { done, total, blocked });
  }, [tabKey, plan]);
  const pendingFor = useMemo(() => (machineId ? { machineId, sessionId } : undefined), [machineId, sessionId]);
  const queue = usePromptQueue(session);

  const answer = (id: string, payload: AnswerPayload) => {
    session.answer(id, payload).catch(() => undefined); // the dialog shows the error
  };

  const windowSize = useWindowDimensions();
  const [paneWidth, setPaneWidth] = useState<number | null>(null);
  const collapse = (paneWidth ?? windowSize.width) < TINY;

  const images = useMemo(() => new ImageFetches((ref) => session.fetchImage(ref)), [session]);

  return (
    <ExpandedContext.Provider value={expanded}>
      <ThoughtClockContext.Provider value={thoughts}>
        <TurnContext.Provider value={turn}>
          <SurfacesContext.Provider value={surfacesValue}>
            <View ref={frameRef} onLayout={onFrameLayout} style={styles.frame}>
            <Animated.View testID="conversation-column" style={[styles.screen, lift]}>
              {underTabStrip ? null : <Header title={title} machineName={machineName} state={state} onBack={onBack} />}
              {status === 'reconnecting' && !ended ? (
                <View style={styles.banner}>
                  <Notice bad icon="off">{t('native.conversation.reconnecting', { machine: machineName })}</Notice>
                </View>
              ) : null}
              {sessionError && !ended ? (
                <View style={styles.banner}>
                  <Notice bad icon="error">
                    {sessionError}
                  </Notice>
                </View>
              ) : null}
              <View style={styles.body}>
                {planned && !ended && (look === 'island' || look === 'line') ? <View testID="todo-band" style={{ height: look === 'line' ? LINE_ROOM : TODO_BAND, flexShrink: 0 }} /> : null}
                {transcript.loaded ? (
                  <ImageFetchContext.Provider value={images}>
                    <TranscriptList
                      items={transcript.items}
                      working={working}
                      empty={ended ? undefined : t('native.conversation.empty')}
                      history={view.history}
                      onOlder={() => session.loadOlder()}
                      onRetryHistory={() => session.retryHistory()}
                    />
                  </ImageFetchContext.Provider>
                ) : ended ? null : (
                  <Loading />
                )}
                {!ended && look === 'island' ? <TodoIsland items={transcript.items} /> : null}
                {!ended ? <TodoOver look={look} items={transcript.items} open={todoOpen} onToggle={toggleTodo} /> : null}
                {!ended ? <TodoNotices items={transcript.items} /> : null}
              </View>
              {ended ? (
                <Ended reason={view.endedReason} log={view.endedLog} />
              ) : (
                <View testID="composer-column" style={styles.column}>
                  {waits ? (
                    <View testID="question-place" style={[styles.dialog, styles.give]}>
                      <QuestionDialog questions={questions} onAnswer={answer} pendingFor={pendingFor} />
                    </View>
                  ) : null}
                  {controlsState.reviewConfirm ? (
                    <View style={styles.dialog}>
                      <ReviewConfirm
                        confirmation={controlsState.reviewConfirm}
                        onAnswer={(approved) => {
                          const c = controlsState.reviewConfirm;
                          if (approved && c) void controls.setReview(c.enabled, c.scope, c.token).catch(() => undefined);
                          else controls.dismissReview();
                        }}
                      />
                    </View>
                  ) : controlsState.reviewError ? (
                    <Pressable accessibilityRole="alert" accessibilityHint={t('native.conversation.tap_dismiss')} onPress={() => controls.dismissReview()} style={styles.dialog}>
                      <Notice bad icon="error">
                        {controlsState.reviewError}
                      </Notice>
                    </Pressable>
                  ) : null}
                  <TodoAbove look={look} items={transcript.items} open={todoOpen} onToggle={toggleTodo} working={working} />
                  {queue.gone ? (
                    <Pressable accessibilityHint={t('native.conversation.tap_dismiss')} onPress={queue.dismissGone} style={styles.dialog}>
                      <Notice>{t('session.activity.queued_gone')}</Notice>
                    </Pressable>
                  ) : null}
                  <View testID="queue-lines" style={styles.lines} onLayout={(e) => setPaneWidth(e.nativeEvent.layout.width)}>
                    <QueueRows queue={queue.rows} disabled={queue.stopping || offline || queue.editing} collapse={collapse} onEdit={(i) => void queue.edit(i).then((back) => back && input.current?.focus())} />
                    <ActivityLine
                      working={working}
                      stopping={queue.stopping}
                      startedAt={agent.startedAt}
                      rate={rate}
                      phase={activity.phase}
                      tool={activity.tool}
                      queued={queue.rows.length}
                      collapse={collapse}
                      status={
                        look === 'drawer' ? (
                          <View style={styles.status}>
                            <TodoRing items={transcript.items} open={todoOpen} onToggle={toggleTodo} />
                            <StatusIcons icons={icons} onOpen={openSheet} />
                          </View>
                        ) : (
                          <StatusIcons icons={icons} onOpen={openSheet} />
                        )
                      }
                      onSendNow={() => void queue.sendNow()}
                    />
                  </View>
                  <Composer
                    key={`${key}:${draftsLoaded}`}
                    disabled={offline || !transcript.loaded || !draftsLoaded}
                    working={working}
                    waits={waits}
                    initialText={draft?.text}
                    initialImages={draft?.images}
                    onDraft={onDraft}
                    onSend={(text, images) =>
                      session.send(text, images).then((sent) => {
                        // Also when the screen was left while it went out.
                        store.sent(key, text, images);
                        return sent;
                      })
                    }
                    onStop={queue.stop}
                    commands={controlsState.commands}
                    onWantCommands={() => controls.loadCommands()}
                    controls={pieces}
                    prepend={queue.putBack}
                    holding={queue.editing}
                    inputRef={input}
                    draftRef={composerDraft}
                    todoChip={look === 'chip' ? <TodoChip items={transcript.items} open={todoOpen} onToggle={toggleTodo} /> : undefined}
                    behind={look === 'drawer' ? <TodoDrawer items={transcript.items} open={todoOpen} onToggle={toggleTodo} /> : undefined}
                  />
                </View>
              )}
              {shownSheet && !ended ? <ControlSheet kind={shownSheet} controls={controls} state={controlsState} agent={agent} lastUsage={transcript.lastUsage} onClose={closeSheet} /> : null}
            </Animated.View>
            </View>
          </SurfacesContext.Provider>
        </TurnContext.Provider>
      </ThoughtClockContext.Provider>
    </ExpandedContext.Provider>
  );
}

function Loading() {
  useTheme();
  const t = useT();
  return (
    <View style={styles.loading} accessibilityRole="progressbar" accessibilityLabel={t('native.conversation.loading_label')}>
      <View style={styles.loadingLine}>
        <Spinner color={colors.muted} size={14} />
        <Text style={styles.loadingText}>{t('native.conversation.loading')}</Text>
      </View>
      {[0.9, 0.6, 0.75].map((w, i) => (
        <View key={i} style={[styles.skeleton, { width: `${w * 100}%` }]} />
      ))}
    </View>
  );
}

function Ended({ reason, log }: { reason: string | null; log: readonly string[] }) {
  useTheme();
  const t = useT();
  const text = reason ? reason.charAt(0).toUpperCase() + reason.slice(1) : '';
  return (
    <View style={styles.ended} accessibilityRole="summary">
      <Text style={styles.endedTitle}>{t('phone.ui.ended_title')}</Text>
      {text ? <Text style={styles.endedText}>{text}</Text> : null}
      {log.length ? (
        <Text testID="ended-log" style={styles.endedLog} selectable>
          {log.join('\n')}
        </Text>
      ) : null}
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  frame: { flex: 1 },
  screen: { flex: 1, backgroundColor: colors.panel },
  banner: { paddingTop: space.gap },
  body: { flex: 1, flexDirection: 'column' },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  column: { gap: 6, flexShrink: 1 },
  dialog: { paddingHorizontal: 12, paddingTop: 6 },
  give: { flexShrink: 1, minHeight: 0 },
  lines: { paddingHorizontal: 12 },
  loading: { padding: space.section, gap: space.inset },
  loadingLine: { flexDirection: 'row', alignItems: 'center', gap: space.gap },
  loadingText: { color: colors.muted, fontSize: type.tab },
  skeleton: { height: 14, borderRadius: radius.small, backgroundColor: colors.surface },
  ended: { ...card(), margin: 12, padding: space.inset, gap: 4 },
  endedTitle: { color: colors.fg, fontSize: type.title, fontWeight: '600' },
  endedText: { color: colors.muted, fontSize: type.tab },
  endedLog: { color: colors.muted, fontFamily: type.monoFamily, fontSize: 11 },
}));
