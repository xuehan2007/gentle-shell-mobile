import { t } from '../i18n';
import { ALREADY_ATTACHED, RelayRequestError } from '../relay/client';
import { systemClock, type Clock, type TimerHandle } from '../relay/clock';
import {
  checkDesktopMethod,
  configWritePayload,
  desktopAnswer,
  desktopPayload,
  DesktopRequestError,
  forgetConfigWritePayload,
  type ConfigWriteCapability,
  type DesktopMethod,
  type DesktopWriteMethod,
} from '../relay/desktop';
import type { RelayMessage } from '../relay/protocol';
import { whenLive, WRITE_LIVE_LIMIT_MS, type WriteCancel } from './liveWait';
import type { ConversationRelay } from './relayPort';
import { adjacentBefore, fetchCommand, fillChunk, initialChunk, olderFetch, parsePage, type Fetch, type Page } from './history';
import { forgetTurnStart, rememberTurnStart, turnStartOf } from './turnClock';
import { surfaceOutcome, type SurfaceOutcome } from './surfaces';
import {
  addCommandOutput,
  addNotice,
  applyRecord,
  emptyTranscript,
  finishShell,
  loadSnapshot,
  recordAnswer,
  rejectShell,
  resolveQuestion,
  setQuestionState,
  shellOutput,
  startShell,
  windowOf,
  type ToolOrigin,
} from './transcript';
import type { AnswerPayload, CommandOutputItem, Item, NoticeTone, OutgoingImage, QueuedMessage, ToolItem, TranscriptState } from './types';

/**
 * `reconnecting` keeps the last known transcript; `ended` means the host refused the session or its
 * agent stopped (`endedReason`, `endedLog`).
 */
export type ConversationStatus = 'idle' | 'attaching' | 'live' | 'reconnecting' | 'ended';

/**
 * Older history: `older` while a page before the oldest shown can be asked for; `status` "loading"
 * while one is on its way, "retry" after one failed (en.json `session.history.loading`, `.retry`).
 */
export interface HistoryView {
  older: boolean;
  status: 'loading' | 'retry' | null;
}

export interface ConversationView {
  status: ConversationStatus;
  endedReason: string | null;
  endedLog: readonly string[];
  transcript: TranscriptState;
  history: HistoryView;
}

export interface ConversationSessionOptions {
  relay: ConversationRelay;
  session: string;
  clock?: Clock;
  answerTimeoutMs?: number;
  desktopTimeoutMs?: number;
}

export const DEFAULT_ANSWER_TIMEOUT_MS = 15000;
export const DEFAULT_DESKTOP_TIMEOUT_MS = 30000;

/** The host's refusal of a record too large for its line: resync. */
const RECORD_TOO_LARGE = 'session record exceeds the relay line limit';
const IMAGE_GONE = 'that image is no longer here';
/** Notices this long after Pi answered a command are still its output. */
export const OUTPUT_GRACE_MS = 1500;
/**
 * en.json `session.submit.shell_attachments`, in English: a `!` line with attachments is refused
 * (in the active language).
 */
export const SHELL_ATTACHMENTS = 'Shell commands cannot carry attachments. Remove them or drop the leading !.';
const NO_HISTORY: HistoryView = { older: false, status: null };
const NO_LOG: readonly string[] = Object.freeze([]);
const AGENT_STOPPED = "the session's agent stopped";
export const STDERR_MAX_LINES = 12;
export const STDERR_MAX_LINE_CHARS = 240;

interface Capture {
  id: number;
  command: string;
  notices: CommandOutputItem['notices'];
  replied: number | null;
}

interface PendingAnswer {
  payload: AnswerPayload;
  resolve(): void;
  reject(error: Error): void;
  timer: TimerHandle;
}

interface PendingDesktop {
  resolve(data: unknown): void;
  reject(error: Error): void;
  timer: TimerHandle;
}

export class ConversationSession {
  readonly session: string;
  private readonly relay: ConversationRelay;
  private readonly clock: Clock;
  private readonly answerTimeoutMs: number;
  private _view: ConversationView = { status: 'idle', endedReason: null, endedLog: NO_LOG, transcript: emptyTranscript(), history: NO_HISTORY };
  private readonly listeners = new Set<(view: ConversationView) => void>();
  private readonly outcomeListeners = new Set<(outcome: SurfaceOutcome) => void>();
  private readonly answers = new Map<string, PendingAnswer>();
  private readonly desktopTimeoutMs: number;
  private readonly desktops = new Map<string, PendingDesktop>();
  private desktopSeq = 0;
  private unsubscribe: (() => void)[] = [];
  private started = false;
  private suspended = false;
  /** An attach refused as already attached was retried once (detach, attach). */
  private reattached = false;
  /** Records count only once this attachment's snapshot came. */
  private haveSnapshot = false;
  /**
   * A snapshot came since this connection first attached, even if a later re-attachment on it has
   * none yet.
   */
  private snapshotted = false;
  /** Tells attachments apart, so a stale attach's failure is ignored. */
  private attachment = 0;
  private dropped = false;
  private capture: Capture | null = null;
  private captureSeq = 0;
  private activeShell: string | null = null;
  private pages: Page[] = [];
  private projected = 0;
  private origins = new Map<string, ToolOrigin>();
  private retryFetch: Fetch | null = null;
  private historyEpoch = 0;

  constructor(options: ConversationSessionOptions) {
    this.relay = options.relay;
    this.session = options.session;
    this.clock = options.clock ?? systemClock;
    this.answerTimeoutMs = options.answerTimeoutMs ?? DEFAULT_ANSWER_TIMEOUT_MS;
    this.desktopTimeoutMs = options.desktopTimeoutMs ?? DEFAULT_DESKTOP_TIMEOUT_MS;
  }

  get view(): ConversationView {
    return this._view;
  }

  subscribe(listener: (view: ConversationView) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onSurfaceOutcome(listener: (outcome: SurfaceOutcome) => void): () => void {
    this.outcomeListeners.add(listener);
    return () => void this.outcomeListeners.delete(listener);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.unsubscribe = [this.relay.subscribe((message) => this.receive(message)), this.relay.onState((state) => this.connection(state))];
    if (this.relay.state === 'connected') this.attachFresh();
    else this.update({ status: 'reconnecting' });
  }

  /**
   * The app went to the background: detach, as a tab that stops following does, so no attachment is
   * left on the host while nobody reads it; the conversation keeps what it shows.
   */
  suspend(): void {
    if (!this.started || this.suspended || this._view.status === 'ended') return;
    this.suspended = true;
    const attached = this._view.status === 'live' || this._view.status === 'attaching';
    this.detachNow();
    if (attached && this.relay.state === 'connected') this.relay.detach(this.session).catch(() => undefined);
    this.update({ status: 'reconnecting' });
  }

  resume(): void {
    if (!this.started || !this.suspended) return;
    this.suspended = false;
    if (this._view.status === 'ended') return;
    if (this.relay.state === 'connected') this.attachFresh();
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    const suspended = this.suspended;
    this.suspended = false;
    this.attachment++;
    for (const off of this.unsubscribe) off();
    this.unsubscribe = [];
    for (const [id, pending] of this.answers) this.settleAnswer(id, pending, new RelayRequestError(t('native.conversation.stopped_error'), 'closed'));
    for (const id of [...this.desktops.keys()]) this.settleDesktop(id, new RelayRequestError(t('native.conversation.stopped_error'), 'closed'));
    if (this.relay.state === 'connected' && !suspended && this._view.status !== 'ended') this.relay.detach(this.session).catch(() => undefined);
    this.update({ status: 'idle' });
  }

  send(text: string, images?: OutgoingImage[]): Promise<RelayMessage> {
    const typed = text.trim();
    if (typed.startsWith('!') && images?.length) return Promise.reject(new Error(t('session.submit.shell_attachments')));
    if (typed.startsWith('!')) return this.runShell(typed.slice(1));
    return this.promptAs(text, images, this._view.transcript.agent.working);
  }

  /**
   * A `!` line runs on the session's machine through the RPC `bash` command; `!!cmd` keeps the
   * output out of the agent's context. Once sent it has no request timer.
   */
  private runShell(rest: string): Promise<RelayMessage> {
    const exclude = rest.startsWith('!');
    const command = (exclude ? rest.slice(1) : rest).trim();
    if (!command) return Promise.resolve({ type: 'response', command: 'bash', success: false } as RelayMessage);
    const started = startShell(this._view.transcript, command);
    this.activeShell = started.key;
    this.setTranscript(started.state);
    const key = started.key;
    const sent = this.commandWrite({ type: 'bash', command, excludeFromContext: exclude }, { timeout: false });
    sent.then(
      (record) => {
        if (this.activeShell === key) this.activeShell = null;
        const data = (record.data ?? {}) as { exitCode?: unknown; output?: unknown };
        const code = typeof data.exitCode === 'number' ? data.exitCode : null;
        this.setTranscript(finishShell(this._view.transcript, key, code, typeof data.output === 'string' ? data.output : null));
      },
      (error: unknown) => {
        if (this.activeShell === key) this.activeShell = null;
        this.setTranscript(rejectShell(this._view.transcript, key, error instanceof Error ? error.message : String(error)));
      },
    );
    // The desktop clears the composer either way: a refusal is the card's, not the composer's.
    return sent.catch(() => ({ type: 'response', command: 'bash', success: false }) as RelayMessage);
  }

  prompt(text: string, images?: OutgoingImage[]): Promise<RelayMessage> {
    return this.promptAs(text, images, false);
  }

  private promptAs(text: string, images: OutgoingImage[] | undefined, steer: boolean): Promise<RelayMessage> {
    const command = withImages({ type: 'prompt', message: text }, images);
    if (steer) command.streamingBehavior = 'steer';
    let capture: number | null = null;
    if (text.trimStart().startsWith('/')) {
      if (this.capture) this.finishCapture(this.capture.id);
      capture = ++this.captureSeq;
      this.capture = { id: capture, command: text.trim(), notices: [], replied: null };
    }
    const sent = this.command(command);
    if (capture != null) {
      const id = capture;
      sent.then(
        (record) => this.commandReplied(id, (record.data as { disposition?: unknown } | undefined)?.disposition === 'handled'),
        () => this.commandReplied(id, false),
      );
    }
    return sent;
  }

  /**
   * Run an extension command (`/gentle-ui:event …`) without adding a turn: Pi runs extension
   * commands at once, even mid-stream.
   */
  async runExtensionCommand(text: string): Promise<void> {
    const record = await this.command({ type: 'prompt', message: text });
    const disposition = (record.data as { disposition?: unknown } | undefined)?.disposition;
    if (disposition !== 'handled') throw new Error(`${t('session.state.desktop.not_handled_prefix')} ${text} (disposition ${JSON.stringify(disposition ?? null)}). ${t('session.state.desktop.not_handled_suffix')}`);
  }

  requeue(message: QueuedMessage): Promise<RelayMessage> {
    return this.command({ type: message.kind === 'steering' ? 'steer' : 'follow_up', message: message.text });
  }

  abort(): Promise<RelayMessage> {
    return this.command({ type: 'abort' });
  }

  async fetchImage(ref: string): Promise<{ mimeType: string; data: string } | null> {
    try {
      const record = await this.command({ type: 'get_image', ref });
      const data = (record.data ?? {}) as { data?: unknown; mimeType?: unknown };
      if (typeof data.data !== 'string') return null;
      return { mimeType: typeof data.mimeType === 'string' ? data.mimeType : '', data: data.data };
    } catch (error) {
      if (error instanceof Error && error.message.includes(IMAGE_GONE)) return null;
      throw error;
    }
  }

  loadOlder(): void {
    if (this._view.history.status != null || this._view.status !== 'live') return;
    const oldest = this.pages[0];
    const fetch = oldest ? olderFetch(oldest) : null;
    if (fetch) this.fetchHistory(fetch, false);
  }

  retryHistory(): void {
    const fetch = this.retryFetch;
    if (!fetch || this._view.status !== 'live') return;
    this.fetchHistory(fetch, fetch.kind === 'chunk' && this.pages.length === 1 && fetch.page === this.pages[0]);
  }

  answer(questionId: string, payload: AnswerPayload): Promise<void> {
    const known = this.answers.get(questionId);
    if (known) this.settleAnswer(questionId, known, new RelayRequestError(t('native.conversation.answered_again'), 'closed'));
    this.setTranscript(setQuestionState(this._view.transcript, questionId, { state: 'sending', error: '' }));
    return new Promise<void>((resolve, reject) => {
      const pending: PendingAnswer = {
        payload,
        resolve,
        reject,
        timer: this.clock.setTimeout(
          () => this.settleAnswer(questionId, pending, new RelayRequestError(t('native.conversation.answer_timed_out', { ms: this.answerTimeoutMs }), 'timeout')),
          this.answerTimeoutMs,
        ),
      };
      this.answers.set(questionId, pending);
      try {
        this.relay.send({ type: 'answer', session: this.session, id: questionId, ...payload });
      } catch (error) {
        this.settleAnswer(questionId, pending, error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private settleAnswer(id: string, pending: PendingAnswer, error: Error | null): void {
    if (this.answers.get(id) !== pending) return;
    this.answers.delete(id);
    this.clock.clearTimeout(pending.timer);
    if (error) {
      this.setTranscript(setQuestionState(this._view.transcript, id, { state: 'open', error: error.message }));
      pending.reject(error);
    } else {
      this.setTranscript(recordAnswer(this._view.transcript, id));
      pending.resolve();
    }
  }

  /** Pi answered extension command `id`: a handled one's output is final `OUTPUT_GRACE_MS` later; anything else started a turn. */
  private commandReplied(id: number, handled: boolean): void {
    const capture = this.capture;
    if (!capture || capture.id !== id) return;
    if (!handled) {
      this.capture = null;
      return;
    }
    capture.replied ??= this.clock.now();
    this.clock.setTimeout(() => this.finishCapture(id), OUTPUT_GRACE_MS);
  }

  private finishCapture(id: number): void {
    const capture = this.capture;
    if (!capture || capture.id !== id) return;
    this.capture = null;
    if (capture.notices.length) this.setTranscript(addCommandOutput(this._view.transcript, capture.command, capture.notices));
  }

  /**
   * A `notify`: kept by the open command while inside its window; otherwise only an error reaches
   * the reader.
   */
  private notify(record: Record<string, unknown>): void {
    const message = typeof record.message === 'string' ? record.message : '';
    const tone: NoticeTone = record.notifyType === 'error' ? 'bad' : record.notifyType === 'warning' ? 'warn' : 'info';
    const capture = this.capture;
    if (capture && (capture.replied == null || this.clock.now() - capture.replied < OUTPUT_GRACE_MS)) {
      capture.notices.push({ tone, text: message });
      return;
    }
    if (tone === 'bad') this.setTranscript(addNotice(this._view.transcript, 'bad', message));
  }

  private installHistory(snapshot: RelayMessage): void {
    this.historyEpoch++;
    this.retryFetch = null;
    const page = parsePage(snapshot);
    if (!page || page.bounds.after != null) {
      this.pages = [];
      this.projected = 0;
      this.origins = new Map();
      this.setHistory(NO_HISTORY);
      return;
    }
    this.pages = [page];
    const window = windowOf(page.messages, true, page.bounds.start);
    this.projected = window.items.length;
    this.origins = window.origins;
    const chunk = initialChunk(page);
    if (chunk) this.fetchHistory(chunk, true);
    else this.setHistory({ older: page.bounds.before != null, status: null });
  }

  private fetchHistory(fetch: Fetch, initial: boolean): void {
    const epoch = ++this.historyEpoch;
    this.retryFetch = null;
    this.setHistory({ older: this._view.history.older, status: 'loading' });
    const done = (page: Page | null) => {
      if (epoch !== this.historyEpoch || this._view.status !== 'live') return;
      if (!page) {
        this.retryFetch = fetch;
        this.setHistory({ older: this._view.history.older, status: 'retry' });
        return;
      }
      if (fetch.kind === 'page' && page.fragment) {
        // A huge message: enter at its last chunk, the seam with what is shown.
        this.fetchHistory({ kind: 'chunk', page, offset: page.fragment.last ?? 0 }, false);
        return;
      }
      this.pages = initial ? [page] : [page, ...this.pages];
      const transcript = this._view.transcript;
      const window = windowOf(
        this.pages.flatMap((p) => p.messages),
        true,
        this.pages[0].bounds.start,
      );
      const items = keepShown(transcript.items.slice(0, this.projected), this.origins, window.items, window.origins);
      this.setTranscript({ ...transcript, items: [...items, ...transcript.items.slice(this.projected)] });
      this.projected = items.length;
      this.origins = window.origins;
      this.setHistory({ older: this.pages[0].bounds.before != null, status: null });
    };
    this.command(fetchCommand(fetch)).then(
      (record) => {
        if (fetch.kind === 'chunk') return done(fillChunk(fetch.page, record.data, fetch.offset));
        const page = parsePage(record.data);
        const edge = this.pages[0];
        done(page && edge && adjacentBefore(edge, page) ? page : null);
      },
      () => done(null),
    );
  }

  private setHistory(history: HistoryView): void {
    const now = this._view.history;
    if (now.older !== history.older || now.status !== history.status) this.update({ history });
  }

  desktopRequest(method: DesktopMethod, params: Record<string, unknown> = {}): Promise<unknown> {
    // The barrier (relay/desktopMethods.ts): a method this app doesn't send is refused here, before anything.
    try {
      checkDesktopMethod(method);
    } catch (error) {
      return Promise.reject(error);
    }
    const requestId = `gn-desktop-${++this.desktopSeq}`;
    return this.sendDesktop(method, requestId, desktopPayload(requestId, method, params));
  }

  desktopWrite(method: DesktopWriteMethod, params: Record<string, unknown> = {}, options: { cancel?: WriteCancel } = {}): Promise<unknown> {
    try {
      checkDesktopMethod(method, 'writes');
    } catch (error) {
      return Promise.reject(error);
    }
    return whenLive(this, () => this.desktopRequest(method, params), { clock: this.clock, limitMs: WRITE_LIVE_LIMIT_MS, cancels: [options.cancel] });
  }

  desktopConfigWrite(capability: ConfigWriteCapability, params: Record<string, unknown>): Promise<unknown> {
    const requestId = `gn-desktop-${++this.desktopSeq}`;
    let payload: string;
    try {
      payload = configWritePayload(capability, requestId, params);
    } catch (error) {
      return Promise.reject(error);
    }
    const sent = this.sendDesktop('set_config', requestId, payload);
    // Sent or refused by the relay client, the text is never sendable again.
    forgetConfigWritePayload(payload);
    return sent;
  }

  commandWrite(command: Record<string, unknown>, options: { cancel?: WriteCancel; timeout?: boolean } = {}): Promise<RelayMessage> {
    const send = () => (options.timeout === false ? this.command(command, { timeout: false }) : this.command(command));
    return whenLive(this, send, { clock: this.clock, limitMs: WRITE_LIVE_LIMIT_MS, cancels: [options.cancel] });
  }

  private sendDesktop(method: string, requestId: string, payload: string): Promise<unknown> {
    return new Promise<unknown>((resolve, reject) => {
      this.desktops.set(requestId, {
        resolve,
        reject,
        timer: this.clock.setTimeout(
          () => this.settleDesktop(requestId, new RelayRequestError(t('native.relay.timed_out', { label: method, ms: this.desktopTimeoutMs }), 'timeout')),
          this.desktopTimeoutMs,
        ),
      });
      this.relay.desktop(this.session, payload).then(
        (response) => {
          const record = (response.record && typeof response.record === 'object' ? response.record : {}) as RelayMessage;
          if (record.success === false) this.settleDesktop(requestId, new RelayRequestError(String(record.error ?? 'the session refused the request'), 'host'));
        },
        (error: unknown) => this.settleDesktop(requestId, error instanceof Error ? error : new Error(String(error))),
      );
    });
  }

  private settleDesktop(requestId: string, error: Error | null, data?: unknown): void {
    const pending = this.desktops.get(requestId);
    if (!pending) return;
    this.desktops.delete(requestId);
    this.clock.clearTimeout(pending.timer);
    if (error) pending.reject(error);
    else pending.resolve(data);
  }

  async command(command: Record<string, unknown>, options?: { timeout?: boolean }): Promise<RelayMessage> {
    const response = await (options ? this.relay.request(this.session, command, options) : this.relay.request(this.session, command));
    const record = (response.record && typeof response.record === 'object' ? response.record : {}) as RelayMessage;
    if (record.success === false) throw new RelayRequestError(String(record.error ?? 'the agent refused the command'), 'host');
    return record;
  }

  /** A first attach on this connection: a stop before its snapshot ends the session. */
  private attachFresh(): void {
    this.snapshotted = false;
    this.attach();
  }

  private attach(): void {
    const attachment = ++this.attachment;
    this.haveSnapshot = false;
    this.historyEpoch++;
    this.update({ status: 'attaching' });
    this.relay.attach(this.session, { historyPaging: true }).then(
      () => {
        if (attachment === this.attachment) this.reattached = false;
      },
      (error: unknown) => {
        if (attachment !== this.attachment || !this.started) return;
        if (!(error instanceof RelayRequestError) || error.kind !== 'host') return;
        // An attachment of this session is left on this connection: detach it and attach again,
        // once, as a resync does, rather than end a session that is there.
        if (error.message === ALREADY_ATTACHED && !this.reattached) {
          this.reattached = true;
          this.relay.detach(this.session).catch(() => undefined);
          this.attach();
          return;
        }
        this.end(refusal(error.message), stopDetails(error.reply ?? {}).stderr);
      },
    );
  }

  /** Requests and answers of the attachment that ends fail; nothing more of it counts. */
  private detachNow(): void {
    this.attachment++;
    this.haveSnapshot = false;
    this.historyEpoch++;
    for (const [id, pending] of this.answers) this.settleAnswer(id, pending, new RelayRequestError(t('native.conversation.detached'), 'closed'));
    for (const id of [...this.desktops.keys()]) this.settleDesktop(id, new RelayRequestError(t('native.conversation.detached'), 'closed'));
  }

  /**
   * A record too large for the relay: detach and attach again; the new snapshot brings the
   * conversation up to date and says a record was dropped.
   */
  private resync(): void {
    this.dropped = true;
    if (!this.haveSnapshot) return;
    this.relay.detach(this.session).catch(() => undefined);
    this.attach();
  }

  reload(): void {
    if (!this.started || this.suspended || !this.haveSnapshot || this.relay.state !== 'connected') return;
    this.relay.detach(this.session).catch(() => undefined);
    this.attach();
  }

  private end(reason: string, log: readonly string[] = NO_LOG): void {
    this.attachment++;
    this.haveSnapshot = false;
    this.historyEpoch++;
    this.update({ status: 'ended', endedReason: reason, endedLog: log.length ? log : NO_LOG });
  }

  private connection(state: string): void {
    if (!this.started || this.suspended || this._view.status === 'ended') return;
    if (state === 'connected') this.attachFresh();
    else {
      this.attachment++;
      this.haveSnapshot = false;
      this.update({ status: 'reconnecting' });
    }
  }

  private receive(message: RelayMessage): void {
    if (!this.started || this.suspended || message.session !== this.session || this._view.status === 'ended') return;
    switch (message.type) {
      case 'snapshot': {
        if (this._view.status !== 'attaching' || this.haveSnapshot) return;
        this.haveSnapshot = true;
        this.snapshotted = true;
        let transcript = loadSnapshot(message, { now: this.clock.now(), previous: this._view.transcript, since: turnStartOf(this.session) });
        if (this.dropped) {
          this.dropped = false;
          transcript = addNotice(transcript, 'warn', t('session.events.record_dropped'));
        }
        if (transcript.agent.working && transcript.agent.startedAt != null) rememberTurnStart(this.session, transcript.agent.startedAt);
        this.update({ status: 'live', transcript });
        this.installHistory(message);
        return;
      }
      case 'event': {
        const desktop = desktopAnswer(message.record);
        if (desktop && this.desktops.has(desktop.requestId)) {
          if (desktop.ok) this.settleDesktop(desktop.requestId, null, desktop.data);
          else this.settleDesktop(desktop.requestId, new DesktopRequestError(desktop.message, desktop.code));
          return;
        }
        const outcome = surfaceOutcome(message.record);
        if (outcome) {
          for (const listener of [...this.outcomeListeners]) listener(outcome);
          return;
        }
        if (!this.haveSnapshot) return;
        const record = (message.record ?? {}) as Record<string, unknown>;
        if (record.type === 'extension_ui_request' && record.method === 'notify') this.notify(record);
        else if (record.type === 'bash_execution_update') {
          if (this.activeShell && typeof record.delta === 'string') this.setTranscript(shellOutput(this._view.transcript, this.activeShell, record.delta));
        } else this.setTranscript(applyRecord(this._view.transcript, record, this.clock.now()));
        return;
      }
      case 'resolved': {
        const id = String(message.id ?? '');
        const pending = this.answers.get(id);
        if (pending) this.settleAnswer(id, pending, null);
        this.setTranscript(resolveQuestion(this._view.transcript, id));
        return;
      }
      case 'detached':
        // An agent that stops before answering get_messages never sends a snapshot; its detach
        // still explains the stop.
        if (!this.haveSnapshot && !this.snapshotted && message.reason === AGENT_STOPPED) {
          const { exitCode, stderr } = stopDetails(message);
          this.end(exitCode == null ? t('native.session.agent_stopped') : t('native.session.agent_exited', { code: exitCode }), stderr);
        } else if (this.haveSnapshot) this.attach();
        return;
      case 'error': {
        const text = String(message.message ?? 'refused');
        const id = typeof message.id === 'string' ? message.id : null;
        if (id != null) {
          const pending = this.answers.get(id);
          if (pending) this.settleAnswer(id, pending, new RelayRequestError(text, 'host'));
        } else if (text === RECORD_TOO_LARGE) {
          this.resync();
        } else {
          this.end(refusal(text), stopDetails(message).stderr);
        }
        return;
      }
      default:
        return;
    }
  }

  private setTranscript(transcript: TranscriptState): void {
    const startedAt = transcript.agent.startedAt;
    if (transcript.agent.working && startedAt != null) rememberTurnStart(this.session, startedAt);
    else if (!transcript.agent.working) forgetTurnStart(this.session);
    if (transcript !== this._view.transcript) this.update({ transcript });
  }

  private update(patch: Partial<ConversationView>): void {
    const next = { ...this._view, ...patch };
    if (next.status !== 'ended') {
      next.endedReason = null;
      next.endedLog = NO_LOG;
    }
    if (
      next.status === this._view.status &&
      next.endedReason === this._view.endedReason &&
      next.endedLog === this._view.endedLog &&
      next.transcript === this._view.transcript &&
      next.history === this._view.history
    )
      return;
    this._view = next;
    for (const listener of [...this.listeners]) listener(next);
  }
}

/**
 * The pages' items rebuilt with an older page before them, keeping how a step already shown is
 * drawn (running, or ended live since) rather than its page's result-less look.
 */
function keepShown(shown: readonly Item[], shownOrigins: ReadonlyMap<string, ToolOrigin>, built: readonly Item[], builtOrigins: ReadonlyMap<string, ToolOrigin>): Item[] {
  const byCall = new Map<string, ToolItem>();
  const byResult = new Map<number, ToolItem>();
  for (const item of shown) {
    if (item.kind !== 'tool') continue;
    const origin = shownOrigins.get(item.key);
    if (!origin || origin.callId !== item.callId) continue;
    if (origin.call !== null) byCall.set(origin.call, item);
    else if (origin.result !== null) byResult.set(origin.result, item);
  }
  return built.map((item) => {
    if (item.kind !== 'tool') return item;
    const origin = builtOrigins.get(item.key);
    if (!origin) return item;
    const same = origin.call !== null ? byCall.get(origin.call) : undefined;
    if (same && same.callId === item.callId) return { ...same, key: item.key };
    const alone = origin.result !== null ? byResult.get(origin.result) : undefined;
    if (alone && alone.callId === item.callId) return { ...alone, key: item.key, name: item.name || alone.name, args: item.args };
    return item;
  });
}

function refusal(reason: string): string {
  return t('native.session.refused', { reason });
}

function stopDetails(message: Record<string, unknown>): { exitCode: number | null; stderr: string[] } {
  const code = message.exitCode;
  const exitCode = typeof code === 'number' && Number.isInteger(code) && code >= -(2 ** 31) && code < 2 ** 31 ? code : null;
  const stderr: string[] = [];
  if (Array.isArray(message.stderr)) {
    for (const raw of message.stderr as unknown[]) {
      if (typeof raw !== 'string') continue;
      const line = raw.replace(/[\r\n]+$/, '');
      if (!line.trim()) continue;
      const chars = Array.from(line);
      stderr.push(chars.length > STDERR_MAX_LINE_CHARS ? `${chars.slice(0, STDERR_MAX_LINE_CHARS - 1).join('')}…` : line);
      if (stderr.length > STDERR_MAX_LINES) stderr.shift();
    }
  }
  return { exitCode, stderr };
}

function withImages(command: Record<string, unknown>, images?: OutgoingImage[]): Record<string, unknown> {
  if (images?.length) command.images = images.map(({ type, mimeType, data }) => ({ type, mimeType, data }));
  return command;
}
