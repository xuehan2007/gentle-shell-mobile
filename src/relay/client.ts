import { t } from '../i18n';
import { NO_CAPABILITIES, OFFERS, parseCapabilities, type Capabilities, type Capability } from './capabilities';
import { systemClock, type Clock, type TimerHandle } from './clock';
import { checkDesktopPayload } from './desktopMethods';
import { checkNotifyMessage, notifyRead, notifySet, notifyTest, parseNotifyStatus, parseNotifyTested, readNtfySetting, NotifyMessageRefused, type NotifyStatus, type NtfySetting } from './notify';
import { parseFolder, parseSessions, type Folder, type RelayMessage, type SessionEntry } from './protocol';
import {
  parseEngramAnswer,
  parseExecResult,
  parseFsFile,
  parseFsListing,
  parseHostMachines,
  type EngramAnswer,
  type EngramRead,
  type ExecRequest,
  type ExecResult,
  type FsFile,
  type FsListing,
  type HostMachines,
} from './tools';
import { RelayRequestError, type RequestErrorKind } from './errors';
import { isPairingRefusal } from './pairing';
import type { RelayConnection, RelayListener, RelayTransport } from './transport';

/**
 * `unreachable` and `refused` retry every 5 s until a dial connects; `closed` means this app closed
 * the client and never retries.
 */
export type ConnectionState = 'connecting' | 'connected' | 'unreachable' | 'refused' | 'closed';

export { RelayRequestError, type RequestErrorKind } from './errors';

export const NOT_ATTACHED = 'this client is not attached to that session';
export const ALREADY_ATTACHED = 'this client is already attached to that session';

export interface RequestOptions {
  /**
   * `false`: no timer; the request fails only when the connection is lost or the session detached
   * (`bash` and `compact` run as long as they need).
   */
  timeout?: boolean;
}

export const RETRY_MS = 5000;
export const DEFAULT_REQUEST_TIMEOUT_MS = 15000;
/** An `exec` with its own time limit waits that long plus this margin for its answer. */
export const EXEC_ANSWER_MARGIN_MS = 30000;
export const NOTIFY_TEST_TIMEOUT_MS = 30000;

export function randomHexId(): string {
  let out = '';
  for (let i = 0; i < 32; i++) out += Math.floor(Math.random() * 16).toString(16);
  return out;
}

let botRequests = 0;

/**
 * `desktop-<16 hex digits>-bot-<n>`: the random nonce keeps it from colliding with another client's
 * counter.
 */
export function newSubmissionId(): string {
  let nonce = '';
  for (let i = 0; i < 16; i++) nonce += Math.floor(Math.random() * 16).toString(16);
  return `desktop-${nonce}-bot-${++botRequests}`;
}

const TOOL_REQUESTS = {
  terminal_open: { capability: 'terminalSessions', answers: ['terminal_opened'] },
  terminal_list: { capability: 'terminalSessions', answers: ['terminals'] },
  terminal_attach: { capability: 'terminalSessions', answers: ['terminal_attached'] },
  terminal_close: { capability: 'terminalSessions', answers: ['terminal_closed'] },
  exec: { capability: 'exec', answers: ['exec_result', 'exec_error'] },
  fs_list: { capability: 'files', answers: ['fs_list_result'] },
  fs_read: { capability: 'files', answers: ['fs_read_result'] },
  engram: { capability: 'engram', answers: ['engram_result'] },
  bot_create: { capability: 'botDefinitions', answers: ['bot_created'] },
  bot_list: { capability: 'botDefinitions', answers: ['bots'] },
  bot_delete: { capability: 'botDelete', answers: ['bot_deleted'] },
  bot_assignment_submit: { capability: 'botAssignments', answers: ['bot_assignment_submitted'] },
  bot_assignment_list: { capability: 'botAssignments', answers: ['bot_assignments'] },
  bot_assignment_start: { capability: 'botAssignmentRuns', answers: ['bot_assignment_run'] },
  bot_assignment_status: { capability: 'botAssignmentRuns', answers: ['bot_assignment_run'] },
  bot_assignment_reply_append: { capability: 'botAssignmentReplies', answers: ['bot_assignment_reply_appended'] },
  bot_assignment_reply_list: { capability: 'botAssignmentReplies', answers: ['bot_assignment_replies'] },
  bot_activation_daily_get: { capability: 'botActivations', answers: ['bot_activation_daily'] },
  bot_activation_daily_set: { capability: 'botActivations', answers: ['bot_activation_daily'] },
} as const satisfies Record<string, { capability: Capability; answers: readonly string[] }>;

export type ToolRequest = keyof typeof TOOL_REQUESTS;

const TOOL_NOTICES = {
  terminal_input: 'terminalSessions',
  terminal_resize: 'terminalSessions',
} as const satisfies Record<string, Capability>;

export type ToolNotice = keyof typeof TOOL_NOTICES;

const toolSpec = (type: string) => (Object.prototype.hasOwnProperty.call(TOOL_REQUESTS, type) ? TOOL_REQUESTS[type as ToolRequest] : null);
const noticeCapability = (type: string): Capability | null => (Object.prototype.hasOwnProperty.call(TOOL_NOTICES, type) ? TOOL_NOTICES[type as ToolNotice] : null);

const TOOL_ANSWERS = new Set<string>(Object.values(TOOL_REQUESTS).flatMap((spec) => spec.answers));

export interface ToolCore {
  tool(type: ToolRequest, fields?: RelayMessage, timeoutMs?: number): Promise<RelayMessage>;
  notice(type: ToolNotice, fields: RelayMessage): void;
  freshId(kind: 'submission' | 'reply'): string;
}

function toolMessage(type: string, id: string, fields: RelayMessage): RelayMessage {
  const message: RelayMessage = { type, id };
  for (const key of Object.keys(fields)) if (key !== 'type' && key !== 'id') message[key] = fields[key];
  return message;
}

/** The messages `send` carries: each needs no answer and none reaches the Desktop channel. */
const RAW_TYPES = new Set(['answer', 'close', 'login_open', 'login_input', 'login_close']);

/** The prompt that carries a Desktop request (gentle-pi's `/gentle:desktop`): only `desktop` builds one, behind its barrier. */
const DESKTOP_PROMPT = '/gentle:desktop';

/** What the host strips before it reads a prompt's command: Unicode white space (U+0085 too) and U+FEFF. */
const LEADING_SPACE = /^[\s\u0085\uFEFF]+/;

function asciiLower(text: string): string {
  return text.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));
}

function isDesktopPrompt(message: string): boolean {
  const text = message.replace(LEADING_SPACE, '');
  return asciiLower(text.slice(0, DESKTOP_PROMPT.length)) === DESKTOP_PROMPT;
}

const TOOL_ANSWERS_HEARD = new Set(['terminal_opened', 'terminal_attached', 'terminal_closed']);

type Match =
  | { answer: 'sessions' | 'machines' }
  /** The notification channels' answers: no id; an `error` without id or session refuses the oldest. */
  | { answer: 'notify' | 'notify_tested' }
  | { answer: 'opened' | 'folder'; id: string }
  | { answer: 'response'; id: string; session: string }
  | { answer: 'snapshot' | 'detached'; session: string }
  | { answer: 'tool'; types: readonly string[]; id: string };

interface Pending {
  label: string;
  match: Match;
  resolve(message: RelayMessage): void;
  reject(error: RelayRequestError): void;
  timer: TimerHandle | null;
}

export interface RelayClientOptions {
  transport: RelayTransport;
  host: string;
  port: number;
  fingerprint?: string;
  clock?: Clock;
  requestTimeoutMs?: number;
  randomId?: () => string;
}

export class RelayClient implements ToolCore {
  readonly host: string;
  readonly port: number;
  readonly fingerprint: string | undefined;
  private readonly transport: RelayTransport;
  private readonly clock: Clock;
  private readonly timeoutMs: number;
  private readonly randomId: () => string;
  private readonly submissionId: () => string;

  private _state: ConnectionState = 'closed';
  private _hello: RelayMessage | null = null;
  private _sessions: SessionEntry[] | null = null;
  private _closeReason: string | null = null;
  private conn: RelayConnection | null = null;
  private connected = false;
  private dialing = false;
  private generation = 0;
  private retryTimer: TimerHandle | null = null;
  private retryFailures = 0;
  private stopped = true;
  private nextId = 1;
  /** The notify messages, one at a time: their answers and refusals carry no id. */
  private notifyQueue: Promise<unknown> = Promise.resolve();
  private readonly pending = new Set<Pending>();
  private readonly stateListeners = new Set<(state: ConnectionState) => void>();
  private readonly messageListeners = new Set<(message: RelayMessage) => void>();

  constructor(options: RelayClientOptions) {
    this.transport = options.transport;
    this.host = options.host;
    this.port = options.port;
    this.fingerprint = options.fingerprint;
    this.clock = options.clock ?? systemClock;
    this.timeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.randomId = options.randomId ?? randomHexId;
    this.submissionId = options.randomId ?? newSubmissionId;
  }

  get state(): ConnectionState {
    return this._state;
  }
  get hello(): RelayMessage | null {
    return this._hello;
  }
  get capabilities(): Capabilities {
    return this._hello ? parseCapabilities(this._hello) : NO_CAPABILITIES;
  }
  get sessions(): SessionEntry[] | null {
    return this._sessions;
  }
  get closeReason(): string | null {
    return this._closeReason;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.dial();
  }

  close(): void {
    this.stopped = true;
    this.generation++;
    this.cancelRetry();
    const conn = this.conn;
    this.conn = null;
    this.connected = false;
    this.dialing = false;
    conn?.close();
    this.failPending('connection closed', 'closed');
    this.setState('closed');
  }

  reconnectNow(): void {
    if (this.stopped || this.connected || this.dialing) return;
    this.dial();
  }

  onState(listener: (state: ConnectionState) => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  subscribe(listener: (message: RelayMessage) => void): () => void {
    this.messageListeners.add(listener);
    return () => this.messageListeners.delete(listener);
  }

  async list(): Promise<SessionEntry[]> {
    return parseSessions(await this.ask({ type: 'list' }, { answer: 'sessions' }, 'list'));
  }

  async open(cwd: string): Promise<string> {
    const id = this.newId();
    const answer = await this.ask({ type: 'open', id, cwd }, { answer: 'opened', id }, 'open');
    return String(answer.session ?? '');
  }

  async browse(path: string): Promise<Folder> {
    const id = this.newId();
    return parseFolder(await this.ask({ type: 'browse', id, path }, { answer: 'folder', id }, 'browse'));
  }

  attach(session: string, options: { historyPaging?: boolean } = {}): Promise<RelayMessage> {
    const message: RelayMessage = options.historyPaging ? { type: 'attach', session, historyPaging: true } : { type: 'attach', session };
    return this.ask(message, { answer: 'snapshot', session }, 'attach');
  }

  detach(session: string): Promise<RelayMessage> {
    for (const pending of [...this.pending]) {
      if (pending.match.answer === 'response' && pending.match.session === session) pending.reject(new RelayRequestError(t('native.relay.session_detached'), 'closed'));
    }
    return this.ask({ type: 'detach', session }, { answer: 'detached', session }, 'detach');
  }

  request(session: string, command: Record<string, unknown>, options: RequestOptions = {}): Promise<RelayMessage> {
    // A `/gentle:desktop` prompt would reach the Desktop channel around its barrier (`desktop`):
    // never sent.
    const message = command.message;
    if (typeof message === 'string' && isDesktopPrompt(message)) {
      return Promise.reject(new RelayRequestError(t('native.relay.desktop_prompt_refused'), 'unsupported'));
    }
    const checked: Record<string, unknown> = {};
    for (const key of Object.keys(command)) if (key !== 'message') checked[key] = command[key];
    if (message !== undefined) checked.message = message;
    const id = this.newId();
    return this.ask({ type: 'request', session, id, command: checked }, { answer: 'response', id, session }, 'request', options.timeout === false ? null : this.timeoutMs);
  }

  desktop(session: string, payload: string): Promise<RelayMessage> {
    // The barrier's last check (desktop.ts): a method this app doesn't send, or a store write not built by its guard, never goes out.
    try {
      checkDesktopPayload(payload);
    } catch (error) {
      return Promise.reject(error);
    }
    const id = this.newId();
    return this.ask({ type: 'desktop', session, id, payload }, { answer: 'response', id, session }, 'desktop');
  }

  async exec(request: ExecRequest): Promise<ExecResult> {
    const fields: RelayMessage = { cwd: request.cwd, argv: request.argv };
    if (request.env) fields.env = request.env;
    if (request.timeoutMs !== undefined) fields.timeoutMs = request.timeoutMs;
    const wait = request.timeoutMs !== undefined ? request.timeoutMs + EXEC_ANSWER_MARGIN_MS : undefined;
    const answer = await this.tool('exec', fields, wait);
    if (answer.type === 'exec_error') throw new RelayRequestError(String(answer.error ?? t('native.relay.program_not_run')), 'host');
    return parseExecResult(answer);
  }

  async fsList(path: string, showIgnored = false): Promise<FsListing> {
    return parseFsListing(await this.tool('fs_list', { path, showIgnored }));
  }

  async fsRead(path: string, limit: number): Promise<FsFile> {
    return parseFsFile(await this.tool('fs_read', { path, limit }));
  }

  async engram(read: EngramRead): Promise<EngramAnswer> {
    return parseEngramAnswer(await this.tool('engram', { read }));
  }

  async machines(): Promise<HostMachines> {
    this.check('host');
    return parseHostMachines(await this.ask({ type: 'machines' }, { answer: 'machines' }, 'machines'));
  }

  // The server's notification channels: the machine's owner's only, so the host may refuse them.

  /** `notify`: how the channels stand (ntfy's URL and whether a token is kept, never the token). */
  notifyStatus(): Promise<NotifyStatus> {
    return this.notifyStatusOf(notifyRead());
  }

  setNtfy(setting: NtfySetting | null): Promise<NotifyStatus> {
    if (setting !== null) {
      const read = readNtfySetting(setting);
      if ('refused' in read) return Promise.reject(new NotifyMessageRefused());
      setting = read.setting;
    }
    return this.notifyStatusOf(notifySet(setting));
  }

  async notifyTest(): Promise<void> {
    const answer = await this.notifyAsk(notifyTest(), { answer: 'notify_tested' }, NOTIFY_TEST_TIMEOUT_MS);
    const tested = parseNotifyTested(answer);
    if (!tested) throw new RelayRequestError(t('native.notify.invalid_answer'), 'host');
    if (tested.error !== null) throw new RelayRequestError(tested.error || t('native.relay.host_refused'), 'host');
  }

  private async notifyStatusOf(message: RelayMessage): Promise<NotifyStatus> {
    const status = parseNotifyStatus(await this.notifyAsk(message, { answer: 'notify' }, this.timeoutMs));
    if (!status) throw new RelayRequestError(t('native.notify.invalid_answer'), 'host');
    return status;
  }

  private notifyAsk(message: RelayMessage, match: Match, timeoutMs: number): Promise<RelayMessage> {
    try {
      checkNotifyMessage(message);
    } catch (error) {
      return Promise.reject(error);
    }
    if (!this.conn || !this.connected) return Promise.reject(new RelayRequestError(t('palette.machines.not_connected'), 'not-connected'));
    const asked = this.notifyQueue.then(() => this.ask(message, match, String(message.type), timeoutMs));
    this.notifyQueue = asked.catch(() => undefined);
    return asked;
  }

  send(message: RelayMessage): void {
    const copy = JSON.parse(JSON.stringify(message)) as RelayMessage;
    const type = copy?.type;
    if (typeof type !== 'string' || !RAW_TYPES.has(type)) {
      throw new RelayRequestError(t('native.relay.raw_refused', { type: JSON.stringify(type ?? null) }), 'unsupported');
    }
    if (!this.conn || !this.connected) throw new RelayRequestError(t('palette.machines.not_connected'), 'not-connected');
    this.conn.send(copy);
  }

  private newId(): string {
    return `gn-${this.nextId++}`;
  }

  private check(capability: Capability): void {
    if (!this.conn || !this.connected) throw new RelayRequestError(t('palette.machines.not_connected'), 'not-connected');
    if (!this.capabilities[capability]) {
      throw new RelayRequestError(t('native.relay.unoffered', { what: t(OFFERS[capability]) }), 'unsupported');
    }
  }

  async tool(type: ToolRequest, fields: RelayMessage = {}, timeoutMs: number = this.timeoutMs): Promise<RelayMessage> {
    const spec = toolSpec(type);
    if (!spec) throw new RelayRequestError(t('native.relay.unoffered', { what: JSON.stringify(type ?? null) }), 'unsupported');
    this.check(spec.capability);
    const id = this.newId();
    return this.ask(toolMessage(type, id, fields), { answer: 'tool', types: spec.answers, id }, type, timeoutMs);
  }

  notice(type: ToolNotice, fields: RelayMessage): void {
    const capability = noticeCapability(type);
    if (!capability) throw new RelayRequestError(t('native.relay.unoffered', { what: JSON.stringify(type ?? null) }), 'unsupported');
    // The id is taken before the check, as it always was: a refused notice still uses one.
    const id = this.newId();
    this.check(capability);
    this.conn!.send(toolMessage(type, id, fields));
  }

  freshId(kind: 'submission' | 'reply'): string {
    return kind === 'submission' ? this.submissionId() : this.randomId();
  }

  private ask(message: RelayMessage, match: Match, label: string, timeoutMs: number | null = this.timeoutMs): Promise<RelayMessage> {
    return new Promise((resolve, reject) => {
      if (!this.conn || !this.connected) {
        reject(new RelayRequestError(t('palette.machines.not_connected'), 'not-connected'));
        return;
      }
      const pending: Pending = {
        label,
        match,
        resolve: (answer) => {
          this.settle(pending);
          resolve(answer);
        },
        reject: (error) => {
          this.settle(pending);
          reject(error);
        },
        timer:
          timeoutMs === null
            ? null
            : this.clock.setTimeout(() => pending.reject(new RelayRequestError(t('native.relay.timed_out', { label, ms: timeoutMs }), 'timeout')), timeoutMs),
      };
      this.pending.add(pending);
      try {
        this.conn.send(message);
      } catch (error) {
        pending.reject(new RelayRequestError(error instanceof Error ? error.message : String(error), 'closed'));
      }
    });
  }

  private settle(pending: Pending): void {
    this.pending.delete(pending);
    if (pending.timer !== null) this.clock.clearTimeout(pending.timer);
  }

  private failPending(message: string, kind: RequestErrorKind): void {
    for (const pending of [...this.pending]) pending.reject(new RelayRequestError(message, kind));
  }

  private dial(): void {
    this.cancelRetry();
    const generation = ++this.generation;
    let refusal: string | null = null;
    let ended = false;
    let wasConnected = false;
    this.connected = false;
    this.dialing = true;
    if (this._state !== 'unreachable' && this._state !== 'refused') this.setState('connecting');
    const listener: RelayListener = {
      onConnected: (hello) => {
        if (generation !== this.generation) return;
        this.dialing = false;
        this.connected = true;
        wasConnected = true;
        this._hello = hello;
        this._closeReason = null;
        this.retryFailures = 0;
        this.setState('connected');
      },
      onMessage: (message) => {
        if (generation !== this.generation) return;
        if (message.type === 'refused') refusal = String(message.reason ?? 'refused');
        this.receive(message);
      },
      onClosed: (reason) => {
        if (generation !== this.generation) return;
        ended = true;
        this.conn = null;
        this.connected = false;
        this.dialing = false;
        this._hello = null;
        this._closeReason = refusal ?? reason;
        this.failPending('connection closed', 'closed');
        if (this.stopped) return;
        // A paired machine that no longer lists this phone, or another key at its address, refuses it.
        if (refusal === null && this.fingerprint !== undefined && isPairingRefusal(reason)) refusal = reason;
        this.setState(refusal !== null ? 'refused' : wasConnected ? 'connecting' : 'unreachable');
        // Back off when the host keeps failing, but retry fast the first few times so a
        // network switch (Wi-Fi <-> hotspot / VPN off) reconnects promptly.
        const delay = Math.min(RETRY_MS * 2 ** Math.min(this.retryFailures, 4), 60000);
        this.retryFailures = Math.min(this.retryFailures + 1, 5);
        this.retryTimer = this.clock.setTimeout(() => {
          this.retryTimer = null;
          this.dial();
        }, delay);
      },
    };
    const conn =
      this.fingerprint === undefined
        ? this.transport.connectTailnet(this.host, this.port, listener)
        : this.transport.connectPaired({ host: this.host, port: this.port, fingerprint: this.fingerprint }, listener);
    if (!ended && generation === this.generation) this.conn = conn;
  }

  private cancelRetry(): void {
    if (this.retryTimer !== null) this.clock.clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private receive(message: RelayMessage): void {
    const type = message.type;
    if (type === 'sessions') {
      this._sessions = parseSessions(message);
      this.resolveWhere((m) => m.answer === 'sessions', message);
      this.emit(message);
      return;
    }
    if (type === 'machines') {
      this.resolveWhere((m) => m.answer === 'machines', message);
      this.emit(message);
      return;
    }
    if (type === 'notify' || type === 'notify_tested') {
      if (!this.resolveWhere((m) => m.answer === type, message, true)) this.emit(message);
      return;
    }
    if (typeof type === 'string' && TOOL_ANSWERS.has(type)) {
      const claimed = this.resolveWhere((m) => m.answer === 'tool' && (m.types as string[]).includes(type) && m.id === message.id, message, true);
      if (!claimed || TOOL_ANSWERS_HEARD.has(type)) this.emit(message);
      return;
    }
    if (type === 'opened' || type === 'folder' || type === 'response') {
      if (this.resolveWhere((m) => m.answer === type && m.id === message.id, message, true)) return;
      this.emit(message);
      return;
    }
    if (type === 'snapshot' || type === 'detached') {
      this.resolveWhere((m) => m.answer === type && m.session === message.session, message, true);
      this.emit(message);
      return;
    }
    if (type === 'error') {
      const error = new RelayRequestError(String(message.message ?? t('native.relay.host_refused')), 'host', message);
      const claimed =
        typeof message.id === 'string'
          ? this.rejectWhere((m) => 'id' in m && m.id === message.id, error)
          : typeof message.session === 'string'
            ? this.refuseSession(message.session, error)
            : this.refuseNotify(error);
      if (!claimed) this.emit(message);
      return;
    }
    this.emit(message);
  }

  private resolveWhere(test: (match: Match & Record<string, unknown>) => boolean, message: RelayMessage, first = false): boolean {
    let found = false;
    for (const pending of [...this.pending]) {
      if (!test(pending.match as Match & Record<string, unknown>)) continue;
      pending.resolve(message);
      found = true;
      if (first) break;
    }
    return found;
  }

  private refuseSession(session: string, error: RelayRequestError): boolean {
    const waiting = [...this.pending].filter((p) => (p.match.answer === 'snapshot' || p.match.answer === 'detached') && p.match.session === session);
    const order = error.message === NOT_ATTACHED ? ['detached', 'snapshot'] : ['snapshot', 'detached'];
    for (const answer of order) {
      const pending = waiting.find((p) => p.match.answer === answer);
      if (pending) {
        pending.reject(error);
        return true;
      }
    }
    return false;
  }

  private refuseNotify(error: RelayRequestError): boolean {
    const waiting = [...this.pending].find((p) => p.match.answer === 'notify' || p.match.answer === 'notify_tested');
    if (!waiting) return false;
    waiting.reject(error);
    return true;
  }

  private rejectWhere(test: (match: Match & Record<string, unknown>) => boolean, error: RelayRequestError): boolean {
    let found = false;
    for (const pending of [...this.pending]) {
      if (!test(pending.match as Match & Record<string, unknown>)) continue;
      pending.reject(error);
      found = true;
    }
    return found;
  }

  private emit(message: RelayMessage): void {
    for (const listener of [...this.messageListeners]) listener(message);
  }

  private setState(state: ConnectionState): void {
    if (state === this._state) return;
    this._state = state;
    for (const listener of [...this.stateListeners]) listener(state);
  }
}
