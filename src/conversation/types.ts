export type ToolStatus = 'running' | 'done' | 'failed';

export type TranscriptImage = { mimeType: string; data: string } | { mimeType: string; ref: string };

export interface OutgoingImage {
  type: 'image';
  mimeType: string;
  data: string;
}

export type Block =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'toolCall'; callId: string; name: string }
  | { type: 'pending' };

export type NoticeTone = 'info' | 'warn' | 'bad';

export interface UserItem {
  kind: 'user';
  key: string;
  text: string;
  images: TranscriptImage[];
  /** When the message was sent (Unix ms), when the host recorded it. */
  sentAt?: number;
}

export interface AnswerStats {
  durationMs: number;
  tokPerSec: number;
}

export interface AssistantItem {
  kind: 'assistant';
  key: string;
  blocks: Block[];
  streaming: boolean;
  error: string | null;
  /** How the finished answer performed: wall time and average output speed. */
  stats?: AnswerStats;
  /** The assistant message's own timestamp (Unix ms), to find its stats after a reload. */
  stamp?: number;
}

export interface ToolItem {
  kind: 'tool';
  key: string;
  callId: string;
  name: string;
  args: Record<string, unknown>;
  status: ToolStatus;
  output: string;
  images: TranscriptImage[];
  details: unknown;
  durationMs: number | null;
}

export interface ShellItem {
  kind: 'shell';
  key: string;
  command: string;
  output: string;
  exitCode: number | null;
  status: ToolStatus;
}

export interface NoticeItem {
  kind: 'notice';
  key: string;
  tone: NoticeTone;
  text: string;
}

export interface CustomItem {
  kind: 'custom';
  key: string;
  customType: string;
  text: string;
  details: unknown;
}

export interface CommandOutputItem {
  kind: 'commandOutput';
  key: string;
  command: string;
  notices: { tone: NoticeTone; text: string }[];
}

export type Item =
  | UserItem
  | AssistantItem
  | ToolItem
  | ShellItem
  | NoticeItem
  | CustomItem
  | CommandOutputItem;

export type QuestionKind = 'confirm' | 'select' | 'input' | 'editor';

export type QuestionOption = string | { label: string; [key: string]: unknown };

export interface Question {
  id: string;
  kind: QuestionKind;
  title: string;
  message: string;
  options: QuestionOption[];
  placeholder: string;
  prefill: string;
  /** The agent's own timeout in ms, after which it answers by itself. */
  timeout: number | null;
  state: 'open' | 'sending' | 'answered';
  error: string;
}

export type AnswerPayload = { confirmed: boolean } | { value: string } | { cancelled: true };

export interface ModelInfo {
  id: string;
  name: string;
  provider: string;
}

export interface AgentState {
  working: boolean;
  startedAt: number | null;
  model: ModelInfo | null;
  thinkingLevel: string | null;
  queue: QueuedMessage[];
}

export interface QueuedMessage {
  kind: 'steering' | 'followUp';
  text: string;
}

export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
}

export interface Diagnostics {
  ignored: number;
  ignoredTypes: Record<string, number>;
}

export interface TranscriptState {
  loaded: boolean;
  items: readonly Item[];
  questions: readonly Question[];
  agent: AgentState;
  lastUsage: Usage | null;
  diagnostics: Diagnostics;
  streamKey: string | null;
  seq: number;
  /** When the assistant message being streamed started (epoch ms). */
  streamStartedAt: number | null;
  /** Recent (time, output tokens) samples of the streaming answer. */
  streamSamples: readonly { at: number; tokens: number }[];
  /** Turn start time (epoch ms), kept across detach/reattach while the agent works. */
  turnStartedAt: number | null;
  /** Answer stats by the assistant message's timestamp, kept across a snapshot reload. */
  statsByStamp: Readonly<Record<string, AnswerStats>>;
  /** Output tokens of the running turn, for its answer stats when it settles. */
  turnOutput: number;
  /** Milliseconds the running turn spent streaming, for its avg tok/s. */
  turnStreamedMs: number;
  /** When the running turn's current assistant message started streaming. */
  turnMessageStartedAt: number | null;
}
