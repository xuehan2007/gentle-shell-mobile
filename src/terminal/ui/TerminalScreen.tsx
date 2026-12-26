import { useContext, useEffect, useMemo, useReducer, useRef, useState, type ComponentType, type Ref } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { WebView as NativeWebView, type WebViewMessageEvent } from 'react-native-webview';

import { useT, type TextKey } from '../../i18n';
import type { RelayClient } from '../../relay/client';
import type { Clock } from '../../relay/clock';
import { alpha, colors, space, type } from '../../theme';
import { ConfirmSheet } from '../../ui/ConfirmSheet';
import { useKeyboardLift } from '../../ui/keyboard';
import { MachineGate } from '../../ui/MachineGate';
import { HARDENED_WEBVIEW, useRendererRestarts, type HardenedProps } from '../../ui/SandboxedHtml';
import { Ico } from '../../ui/Lucide';
import { Spinner } from '../../ui/motion';
import { CtrlLatch, keySequence, type AccessoryKey } from '../input';
import { pageCall, terminalPage, TERMINAL_THEME } from '../page';
import { PageChannel } from '../pageChannel';
import { follow, followedSession, forget, holdOpening, takeOpening } from '../registry';
import { validGridSide } from '../resize';
import { TerminalSession, type TerminalSink, type TerminalState } from '../session';
import { AccessoryBar } from './AccessoryBar';
import { LinkSheet } from './LinkSheet';
import { useFolderLabel } from './useFolderLabel';
import { themed, useTheme } from '../../theme/store';

/** The floating card's part: its header, and what the shell learns. */
export interface FloatingTerminalProps {
  /** The card's own key: its shell is held under it while it opens with the card hidden. */
  slot: string;
  title: string;
  /** Minimise: the card goes, the shell keeps running. */
  onHide(): void;
  onTerminal(terminal: string): void;
  onEnded(): void;
}

export interface TerminalScreenProps {
  machineId: string;
  /** Where a new shell starts, or a listed one runs (`~` when none). */
  cwd?: string;
  /** A listed shell to show instead of opening one. */
  terminal?: string;
  /** Shown in the floating card of a wide window, under its header. */
  floating?: FloatingTerminalProps;
  /** A new shell's resize wait (default the system's). */
  clock?: Clock;
}

export function TerminalScreen({ machineId, cwd, terminal, floating, clock }: TerminalScreenProps) {
  useTheme();
  const t = useT();
  return (
    <MachineGate machineId={machineId} needs="terminalSessions" unavailable={t('native.terminal.unavailable')} icon="jobs">
      {(client, name) => <TerminalPane client={client} machineName={name} cwd={cwd} terminal={terminal} floating={floating} clock={clock} />}
    </MachineGate>
  );
}

const STATUS: Partial<Record<TerminalState, TextKey>> = {
  idle: 'native.terminal.status.idle',
  opening: 'native.terminal.status.opening',
  attaching: 'native.terminal.status.attaching',
  detached: 'native.terminal.status.detached',
  exited: 'native.terminal.status.exited',
  closed: 'native.terminal.status.closed',
};

interface PageViewHandle {
  injectJavaScript(code: string): void;
}
interface PageViewProps extends HardenedProps {
  ref?: Ref<PageViewHandle>;
  testID?: string;
  source: { html: string; baseUrl?: string };
  onMessage(event: WebViewMessageEvent): void;
  javaScriptEnabled?: boolean;
  keyboardDisplayRequiresUserAction?: boolean;
  hideKeyboardAccessoryView?: boolean;
  style?: StyleProp<ViewStyle>;
  containerStyle?: StyleProp<ViewStyle>;
}
const WebView = NativeWebView as unknown as ComponentType<PageViewProps>;

const silent: TerminalSink = { reset: () => undefined, write: () => undefined };

type PageEvent =
  | { type: 'ready'; rows: number; cols: number }
  | { type: 'size'; rows: number; cols: number }
  | { type: 'input'; data: string }
  | { type: 'modes'; applicationCursor: boolean }
  | { type: 'link'; url: string };

/** The longest `input` the page may send at once (characters). */
export const PAGE_INPUT_LIMIT = 64 * 1024;

/** The longest `link` the page may post (characters). */
export const PAGE_LINK_LIMIT = 4096;

/** What the page posted, if it is one of its messages with the right fields; anything else is ignored. */
function readPageEvent(data: string): PageEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const m = value as Record<string, unknown>;
  switch (m.type) {
    case 'ready':
    case 'size':
      return validGridSide(m.rows) && validGridSide(m.cols) ? { type: m.type, rows: m.rows, cols: m.cols } : null;
    case 'input':
      return typeof m.data === 'string' && m.data.length <= PAGE_INPUT_LIMIT ? { type: 'input', data: m.data } : null;
    case 'modes':
      return typeof m.applicationCursor === 'boolean' ? { type: 'modes', applicationCursor: m.applicationCursor } : null;
    case 'link':
      // Its content is judged (and refused with a reason) by LinkSheet.
      return typeof m.url === 'string' && m.url.length <= PAGE_LINK_LIMIT ? { type: 'link', url: m.url } : null;
    default:
      return null;
  }
}

function TerminalPane({
  client,
  machineName,
  cwd,
  terminal,
  floating,
  clock,
}: {
  client: RelayClient;
  machineName: string;
  cwd?: string;
  terminal?: string;
  floating?: FloatingTerminalProps;
  clock?: Clock;
}) {
  const t = useT();
  const webview = useRef<PageViewHandle>(null);
  const [channel] = useState(() => new PageChannel());
  const [session] = useState(
    () =>
      (terminal ? followedSession(client, terminal) : undefined) ??
      (floating ? takeOpening(client, floating.slot) : undefined) ??
      new TerminalSession({ relay: client, sink: channel, clock }),
  );
  const [latch] = useState(() => new CtrlLatch());
  const [ctrl, setCtrl] = useState(false);
  const [ending, setEnding] = useState(false);
  const [endError, setEndError] = useState('');
  const [link, setLink] = useState<string | null>(null);
  // A sheet (link or End) is up: one at a time, and what it shows stays.
  const sheetUp = useRef(false);
  // Whether the keyboard was up when a sheet took it down: it comes back when the sheet closes.
  const refocus = useRef(false);
  // Each mounted page gets a fresh first-load allowance (`guard`).
  const renderer = useRendererRestarts();
  const { guard } = renderer;
  const appCursor = useRef(false);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  // Made again for a new theme, font or size: the page reloads in it, as after a renderer restart.
  const { version } = useTheme();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const html = useMemo(() => terminalPage(), [version]);
  const bottom = useContext(SafeAreaInsetsContext)?.bottom ?? 0;
  // No box measured: the keyboard's whole height over the window's bottom, never less than the bottom inset.
  const { style: lift } = useKeyboardLift({ animate: { padding: bottom } });

  useEffect(() => {
    channel.setPost((json) => webview.current?.injectJavaScript(pageCall(json)));
  }, [channel]);

  // The floating card's part as last rendered (its shell's id and end go there).
  const floatingNow = useRef(floating);
  useEffect(() => {
    floatingNow.current = floating;
  });

  useEffect(() => {
    // A followed shell shows again from what it showed (queued until the page is ready).
    if (session.state !== 'idle') session.setSink(channel);
    const stop = session.onChange(rerender);
    return () => {
      stop();
      const live = session.state === 'attached' || session.state === 'detached' || session.state === 'attaching';
      const card = floatingNow.current;
      if (live && session.terminal) {
        session.setSink(silent);
        follow(client, session);
      } else if (session.terminal) {
        forget(client, session.terminal);
      } else if (session.state === 'opening' && card) {
        // A hidden card's shell still opening: held until its id comes, which the card then learns.
        session.setSink(silent);
        holdOpening(client, card.slot, session, (id) => card.onTerminal(id));
      } else {
        session.dispose();
      }
    };
  }, [client, session, channel]);

  // The floating card's shell: its id once known, and its end.
  const shellId = session.terminal;
  const ended = session.state === 'exited' || session.state === 'closed';
  useEffect(() => {
    if (shellId) floatingNow.current?.onTerminal(shellId);
  }, [shellId]);
  useEffect(() => {
    if (ended) floatingNow.current?.onEnded();
  }, [ended]);

  // Given up: nothing is shown any more, so nothing is kept for the page.
  useEffect(() => {
    if (!renderer.gaveUp) return;
    session.setSink(silent);
    channel.close();
  }, [renderer.gaveUp, session, channel]);

  const send = (text: string) => {
    session.input(latch.consume(text));
    setCtrl(latch.active);
  };

  const pageAsk = (type: 'focus' | 'blur') => {
    if (channel.isReady) webview.current?.injectJavaScript(pageCall(JSON.stringify({ type })));
  };

  // A sheet opens over the screen's bottom, where the soft keyboard is.
  const makeRoom = (): boolean => {
    if (sheetUp.current) return false;
    sheetUp.current = true;
    refocus.current = Keyboard.isVisible();
    Keyboard.dismiss();
    pageAsk('blur');
    return true;
  };
  const giveBack = () => {
    sheetUp.current = false;
    if (refocus.current) pageAsk('focus');
    refocus.current = false;
  };
  const closeLink = () => {
    setLink(null);
    giveBack();
  };
  const closeEnding = () => {
    setEnding(false);
    giveBack();
  };

  const onMessage = (event: WebViewMessageEvent) => {
    const message = readPageEvent(event.nativeEvent.data);
    if (!message) return;
    if (message.type === 'ready') {
      channel.ready();
      if (session.state === 'idle') {
        if (terminal) void session.attach(terminal);
        else void session.open(cwd ?? '~', message.rows, message.cols);
      } else {
        session.resize(message.rows, message.cols);
      }
    } else if (message.type === 'size') {
      session.resize(message.rows, message.cols);
    } else if (message.type === 'input') {
      send(message.data);
    } else if (message.type === 'modes') {
      appCursor.current = message.applicationCursor;
    } else if (message.type === 'link') {
      // An open sheet keeps its link: a later one never replaces what the user is reading.
      if (!makeRoom()) return;
      setLink(message.url);
    }
  };

  const onKey = (key: AccessoryKey) => {
    if (key === 'ctrl') {
      latch.toggle();
      setCtrl(latch.active);
    } else {
      send(keySequence(key, appCursor.current));
    }
    pageAsk('focus');
  };

  const end = async () => {
    setEndError('');
    await session.close();
    if (session.state === 'closed') {
      closeEnding();
      if (session.terminal) forget(client, session.terminal);
    } else {
      setEndError(session.error ?? t('native.terminal.not_ended'));
    }
  };

  // This mounted page's death (`renderer.onDeath` belongs to it): a repeat, or one from a page
  // already replaced, changes nothing.
  const { onDeath } = renderer;
  const pageDied = () => {
    if (onDeath()) channel.unready();
  };

  const folder = useFolderLabel(client, floating ? undefined : cwd);
  const state = session.state;
  const statusKey = STATUS[state];
  const status = state === 'failed' ? t('native.terminal.open_failed', { error: session.error ?? '' }) : statusKey ? t(statusKey) : undefined;
  const live = state === 'attached' || state === 'detached';
  const askEnd = () => {
    if (makeRoom()) setEnding(true);
  };

  return (
    <Animated.View testID="terminal-screen" style={[styles.screen, floating ? null : lift]}>
      {floating ? (
        <View testID="floating-terminal-header" style={styles.header}>
          <Ico name="square-terminal" color={colors.muted} size={14} />
          <Text style={styles.headerTitle} numberOfLines={1}>
            {floating.title}
          </Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t('workspace.floating_terminal.hide')} onPress={floating.onHide} hitSlop={8} style={styles.headerButton}>
            <Ico name="minus" color={colors.muted} size={14} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={t('native.terminal.end_this')} onPress={askEnd} hitSlop={8} style={styles.headerButton}>
            <Ico name="x" color={colors.muted} size={14} />
          </Pressable>
        </View>
      ) : null}
      {status || (live && !floating) ? (
        <View style={styles.strip}>
          {state === 'opening' || state === 'attaching' || state === 'detached' ? <Spinner color={colors.muted} size={12} /> : null}
          {status ? (
            <Text accessibilityRole={state === 'failed' ? 'alert' : undefined} style={[styles.status, state === 'failed' && { color: colors.danger }]} numberOfLines={2}>
              {status}
            </Text>
          ) : (
            <View accessible accessibilityLabel={`${folder} · ${machineName}`} style={styles.where}>
              <Text style={styles.folder} numberOfLines={1}>
                {folder}
              </Text>
              <Text style={styles.machine} numberOfLines={1}>
                {` · ${machineName}`}
              </Text>
            </View>
          )}
          {live && !floating ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t('native.terminal.end_this')} onPress={askEnd} hitSlop={6} style={styles.end}>
              <Text style={styles.endText}>{t('native.terminal.end')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {renderer.gaveUp ? (
        <View style={styles.page}>
          <Text accessibilityRole="alert" style={styles.stopped}>
            {t('native.terminal.page_stopped')}
          </Text>
        </View>
      ) : (
        <WebView
          key={renderer.generation}
          ref={webview}
          testID="terminal-webview"
          {...HARDENED_WEBVIEW}
          source={{ html, baseUrl: '' }}
          onShouldStartLoadWithRequest={guard.shouldStart}
          onMessage={onMessage}
          onLoadStart={() => {
            guard.onLoadStart();
            channel.unready();
          }}
          onLoadEnd={guard.onLoadEnd}
          onContentProcessDidTerminate={pageDied}
          onRenderProcessGone={pageDied}
          javaScriptEnabled
          keyboardDisplayRequiresUserAction={false}
          hideKeyboardAccessoryView
          style={styles.page}
          containerStyle={styles.page}
        />
      )}
      <AccessoryBar ctrl={ctrl} onKey={onKey} />
      {ending ? (
        <ConfirmSheet
          title={t('native.terminal.end_title')}
          body={t('native.terminal.end_body', { machine: machineName })}
          confirm={t('native.terminal.end_confirm')}
          error={endError}
          onConfirm={() => void end()}
          onCancel={closeEnding}
        />
      ) : null}
      {link !== null ? <LinkSheet url={link} onClose={closeLink} /> : null}
    </Animated.View>
  );
}

const styles = themed(() => StyleSheet.create({
  screen: { flex: 1, backgroundColor: TERMINAL_THEME.background },
  strip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.gap,
    paddingHorizontal: space.inset,
    paddingVertical: space.gutter,
    backgroundColor: colors.window,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  status: { flex: 1, color: colors.muted, fontSize: type.tab },
  where: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center' },
  folder: { flexShrink: 1, color: colors.fg, fontSize: type.tab },
  machine: { flexShrink: 0, maxWidth: '50%', color: colors.muted, fontSize: type.tab },
  end: { paddingHorizontal: space.inset, paddingVertical: 4, borderRadius: 999, borderWidth: 1, borderColor: alpha(colors.danger, 0.4) },
  endText: { color: colors.danger, fontSize: type.tab, fontWeight: '600' },
  page: { flex: 1, backgroundColor: TERMINAL_THEME.background },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 36, paddingLeft: 12, paddingRight: 4, backgroundColor: colors.popover, borderBottomWidth: 1, borderBottomColor: colors.border },
  headerTitle: { flex: 1, color: colors.fg, fontSize: type.tab, fontWeight: '500' },
  headerButton: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  stopped: { color: colors.muted, fontSize: type.tab, padding: space.inset },
}));
