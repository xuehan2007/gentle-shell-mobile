import {
  confirmRequest,
  editorRequest,
  HISTORY,
  inputRequest,
  PNG,
  selectRequest,
  snapshot,
  STATE,
  toolCall,
  toolResult,
  update,
  userMessage,
  assistantMessage,
} from './testFixtures';
import {
  addCommandOutput,
  addNotice,
  applyRecord,
  emptyTranscript,
  formatTokens,
  HISTORY_OMITTED,
  HISTORY_UNAVAILABLE,
  loadSnapshot,
  recordAnswer,
  resolveQuestion,
  setQuestionState,
} from './transcript';
import type { AssistantItem, Item, ToolItem, TranscriptState } from './types';

const T0 = 1_000_000;
const WAKE = '[System-generated Gentle Agents notification, not written by the user] Subagent output was delivered to this session above. Review it and continue.';

const load = (extra: Record<string, unknown> = {}) => loadSnapshot(snapshot(extra), { now: T0 });
const empty = () => loadSnapshot(snapshot({ messages: [] }), { now: T0 });
const apply = (state: TranscriptState, records: Record<string, unknown>[], now = T0): TranscriptState =>
  records.reduce((s, r) => applyRecord(s, r, now), state);
const kinds = (state: TranscriptState) => state.items.map((i) => i.kind);
const last = <K extends Item['kind']>(state: TranscriptState, kind: K) =>
  [...state.items].reverse().find((i) => i.kind === kind) as Extract<Item, { kind: K }>;

describe('snapshot', () => {
  it('builds one item per message, a tool item after its call, results folded in', () => {
    const t = load();
    expect(t.loaded).toBe(true);
    expect(kinds(t)).toEqual(['user', 'assistant', 'tool', 'assistant', 'shell', 'custom']);
    expect(t.items[0]).toEqual({ kind: 'user', key: expect.any(String), text: 'List the files', images: [{ mimeType: 'image/png', data: PNG.data }], sentAt: expect.any(Number) });
    expect(t.items[1]).toMatchObject({
      kind: 'assistant',
      streaming: false,
      error: null,
      blocks: [
        { type: 'thinking', text: 'I should run ls.' },
        { type: 'text', text: 'Let me look.' },
        { type: 'toolCall', callId: 'call_1', name: 'bash' },
      ],
    });
    expect(t.items[2]).toMatchObject({ kind: 'tool', callId: 'call_1', name: 'bash', args: { command: 'ls -la' }, status: 'done', output: 'README.md\nsrc', durationMs: null });
    expect(t.items[4]).toMatchObject({ kind: 'shell', command: 'git status', output: 'clean', exitCode: 0, status: 'done' });
    expect(t.items[5]).toMatchObject({ kind: 'custom', customType: 'gentle-agents.result', text: 'found 3 files', details: { agent: 'scout' } });
    expect(t.agent).toEqual({
      working: false,
      startedAt: null,
      model: { id: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5', provider: 'anthropic' },
      thinkingLevel: 'medium',
      queue: [],
    });
    expect(new Set(t.items.map((i) => i.key)).size).toBe(t.items.length);
  });

  it('gives the same keys to the same history loaded twice', () => {
    expect(load().items.map((i) => i.key)).toEqual(load().items.map((i) => i.key));
  });

  it('marks a call without a result failed when the session is not working (a finished turn)', () => {
    const messages = [userMessage('go'), assistantMessage([toolCall('call_9', 'read', { path: 'a.ts' })], { stopReason: 'toolUse' })];
    expect(last(load({ messages }), 'tool').status).toBe('failed');
  });

  it('draws the open step (no result yet, in the newest assistant message) running while the session works, as a live one', () => {
    const messages = [userMessage('go'), assistantMessage([toolCall('call_9', 'read', { path: 'a.ts' })], { stopReason: 'toolUse' })];
    const t = load({ messages, state: { ...STATE, isStreaming: true } });
    expect(last(t, 'tool')).toMatchObject({ callId: 'call_9', status: 'running', output: '', durationMs: null });
    // Its result, when it arrives live, ends it in place.
    const ended = apply(t, [{ type: 'tool_execution_end', toolCallId: 'call_9', toolName: 'read', result: { content: [{ type: 'text', text: 'x' }] }, isError: false, durationMs: 40 }]);
    expect(ended.items.filter((i) => i.kind === 'tool').map((i) => [(i as ToolItem).status, (i as ToolItem).output])).toEqual([['done', 'x']]);
    // The turn settling without it: failed, as a live one.
    expect(last(apply(t, [{ type: 'agent_settled' }]), 'tool').status).toBe('failed');
  });

  it('only the open turn’s steps run: an earlier turn’s call without a result stays failed; a sibling with its result is done', () => {
    const messages = [
      userMessage('first'),
      assistantMessage([toolCall('old', 'bash', { command: 'sleep 9' })], { stopReason: 'toolUse' }),
      userMessage('again'),
      assistantMessage([toolCall('c2', 'read', { path: 'a' }), toolCall('c3', 'read', { path: 'b' })], { stopReason: 'toolUse' }),
      toolResult('c2', 'read', 'A'),
    ];
    const t = load({ messages, state: { ...STATE, isStreaming: true } });
    expect(t.items.filter((i) => i.kind === 'tool').map((i) => [(i as ToolItem).callId, (i as ToolItem).status])).toEqual([
      ['old', 'failed'],
      ['c2', 'done'],
      ['c3', 'running'],
    ]);
  });

  it('a call without a result stays failed while working when a user message follows it, or its message ended in an error or abort', () => {
    const call = toolCall('c1', 'bash', { command: 'x' });
    const working = { ...STATE, isStreaming: true };
    const followed = load({ messages: [assistantMessage([call], { stopReason: 'toolUse' }), userMessage('next')], state: working });
    expect(last(followed, 'tool').status).toBe('failed');
    const aborted = load({ messages: [assistantMessage([call], { stopReason: 'aborted' })], state: working });
    expect(last(aborted, 'tool').status).toBe('failed');
    const errored = load({ messages: [assistantMessage([call], { stopReason: 'error', errorMessage: 'boom' })], state: working });
    expect(last(errored, 'tool').status).toBe('failed');
  });

  it('folds a placeholder result (historyRef) into its call once, and keeps an orphan placeholder as a step', () => {
    const messages = [
      assistantMessage([toolCall('c1', 'read', { path: 'a.ts' })], { stopReason: 'toolUse' }),
      { role: 'toolResult', toolCallId: 'c1', toolName: 'read', content: [{ type: 'text', text: '…' }], historyRef: 'r1' },
      { role: 'toolResult', toolCallId: 'c0', toolName: 'bash', content: [{ type: 'text', text: 'older' }], historyRef: 'r0', isError: true },
    ];
    const t = load({ messages });
    expect(t.items.filter((i) => i.kind === 'tool').map((i) => [(i as ToolItem).callId, (i as ToolItem).name, (i as ToolItem).output, (i as ToolItem).status])).toEqual([
      ['c1', 'read', '…', 'done'],
      ['c0', 'bash', 'older', 'failed'],
    ]);
  });

  it('a call id repeated in one window pairs each call with its own result', () => {
    const messages = [
      assistantMessage([toolCall('c1', 'bash', { command: 'old' })], { stopReason: 'toolUse' }),
      toolResult('c1', 'bash', 'old out', true),
      assistantMessage([toolCall('c1', 'bash', { command: 'new' })], { stopReason: 'toolUse' }),
      toolResult('c1', 'bash', 'new out'),
    ];
    for (const historyPage of [undefined, { generation: 'g', total: 60, start: 10, before: 'g:1', after: null }]) {
      const t = load({ messages, historyPage });
      expect(t.items.filter((i): i is ToolItem => i.kind === 'tool').map(({ args, output, status }) => [args, output, status])).toEqual([
        [{ command: 'old' }, 'old out', 'failed'],
        [{ command: 'new' }, 'new out', 'done'],
      ]);
    }
  });

  it('a paged window keeps a result whose call was left out as a step of its own', () => {
    const messages = [{ role: 'toolResult', toolCallId: 'c7', toolName: 'grep', content: [{ type: 'text', text: 'hits' }], isError: false }];
    expect(load({ messages }).items).toEqual([]);
    const paged = load({ messages, historyPage: { generation: 'g', total: 60, start: 10, before: 'g:1', after: null } });
    expect(paged.items).toEqual([expect.objectContaining({ kind: 'tool', callId: 'c7', name: 'grep', args: {}, status: 'done', output: 'hits' })]);
  });

  it('works while the snapshot says it streams, from now', () => {
    const t = load({ state: { ...STATE, isStreaming: true } });
    expect(t.agent.working).toBe(true);
    expect(t.agent.startedAt).toBe(T0);
  });

  it('carries an error or an abort on assistant messages', () => {
    const messages = [
      assistantMessage([], { stopReason: 'error', errorMessage: 'overloaded' }),
      assistantMessage([], { stopReason: 'error' }),
      assistantMessage([{ type: 'text', text: 'half' }], { stopReason: 'aborted' }),
    ];
    expect(load({ messages }).items.map((i) => (i as AssistantItem).error)).toEqual(['overloaded', 'The provider returned an error', 'Aborted']);
  });

  it('hides the agent wake prompt (alone or with its nonce), a hidden custom message and an empty one', () => {
    const messages = [
      userMessage(WAKE),
      userMessage(`${WAKE} [gentle-agents wake: 44edcc0e-0c33-4c24-92ee-0bd7363ce726]`),
      { role: 'custom', customType: 'x', content: 'hidden', display: false },
      { role: 'custom', customType: 'x', content: '   ' },
    ];
    expect(load({ messages }).items).toEqual([]);
  });

  it('shows what a person wrote even when it quotes the wake, and a wake with images (transcript.rs is_agent_wake)', () => {
    for (const text of [`${WAKE} why did this show up?`, `${WAKE} [gentle-agents wake: not-a-nonce]`, `see: ${WAKE}`, '[System-generated Gentle Agents notification, not written by the user] Review it.']) {
      expect(load({ messages: [userMessage(text)] }).items).toHaveLength(1);
    }
    expect(load({ messages: [userMessage(WAKE, [PNG])] }).items).toHaveLength(1);
  });

  it('keeps every image, by data or by reference, whatever its type (transcript.rs UserImage::parse)', () => {
    const messages = [userMessage('see', [PNG, { type: 'image', mimeType: 'image/jpeg', ref: 'ab12-300' }, { type: 'image', mimeType: 'image/tiff', data: 'x' }])];
    expect((load({ messages }).items[0] as { images: unknown }).images).toEqual([
      { mimeType: 'image/png', data: PNG.data },
      { mimeType: 'image/jpeg', ref: 'ab12-300' },
      { mimeType: 'image/tiff', data: 'x' },
    ]);
  });

  it('marks a failed shell command', () => {
    const t = load({ messages: [{ role: 'bashExecution', command: 'false', output: '', exitCode: 1 }] });
    expect(t.items[0]).toMatchObject({ kind: 'shell', status: 'failed', exitCode: 1 });
  });

  it('opens the snapshot questions of dialog kinds only', () => {
    const t = load({ questions: [confirmRequest, { type: 'extension_ui_request', id: 'n', method: 'notify', message: 'hi' }] });
    expect(t.questions.map((q) => q.id)).toEqual(['q-confirm']);
  });

  it('keeps a question answered before a new snapshot still asks it', () => {
    let t = load({ questions: [confirmRequest] });
    t = recordAnswer(t, 'q-confirm');
    const again = loadSnapshot(snapshot({ questions: [confirmRequest] }), { now: T0, previous: t });
    expect(again.questions[0].state).toBe('answered');
  });

  it('says some messages were left out after the newest ones when history was omitted (rpc.rs apply_snapshot)', () => {
    const t = load({ messages: HISTORY.slice(3), omittedMessages: 120 });
    expect(kinds(t)).toEqual(['assistant', 'shell', 'custom', 'notice']);
    expect(t.items.at(-1)).toMatchObject({ tone: 'warn', text: HISTORY_OMITTED });
  });

  it('says the conversation could not load in full when paging is unavailable', () => {
    const t = load({ messages: [], omittedMessages: 53, historyError: 'paging_unavailable' });
    expect(t.items).toEqual([expect.objectContaining({ kind: 'notice', tone: 'warn', text: HISTORY_UNAVAILABLE })]);
  });

  it('a paged snapshot adds no item: older pages load on scroll', () => {
    const t = load({ messages: HISTORY.slice(3), historyPage: { generation: 'g', start: 400, total: 403, before: 'g:1', after: null } });
    expect(kinds(t)).toEqual(['assistant', 'shell', 'custom']);
  });
});

describe('agent run', () => {
  it('agent_start makes it work until agent_settled; agent_end does not stop it (the desktop)', () => {
    let t = apply(empty(), [{ type: 'agent_start' }], T0 + 5);
    expect(t.agent.working).toBe(true);
    expect(t.agent.startedAt).toBe(T0 + 5);
    t = apply(t, [{ type: 'agent_end', messages: [] }]);
    expect(t.agent.working).toBe(true);
    expect(t.agent.startedAt).toBe(T0 + 5);
    expect(t.diagnostics.ignored).toBe(0);
    t = apply(t, [{ type: 'agent_settled' }]);
    expect(t.agent.working).toBe(false);
  });

  it('agent_settled stops the stream and fails running tools; it adds no item (the desktop has no "Worked for")', () => {
    let t = apply(empty(), [{ type: 'agent_start' }, { type: 'message_start', message: assistantMessage([]) }, { type: 'tool_execution_start', toolCallId: 'c', toolName: 'bash', args: {} }], T0);
    t = applyRecord(t, { type: 'agent_settled' }, T0 + 4200);
    expect(t.agent).toMatchObject({ working: false, startedAt: null });
    expect(t.streamKey).toBeNull();
    expect(last(t, 'assistant').streaming).toBe(false);
    expect(last(t, 'tool').status).toBe('failed');
    expect(kinds(t)).toEqual(['assistant', 'tool']);
  });
});

describe('streaming', () => {
  const started = () => apply(empty(), [{ type: 'agent_start' }, { type: 'message_start', message: assistantMessage([]) }]);

  it('appends text deltas to one assistant item and ends its streaming flag', () => {
    let t = started();
    expect(last(t, 'assistant').streaming).toBe(true);
    t = apply(t, [
      update({ type: 'text_start', contentIndex: 0 }),
      update({ type: 'text_delta', contentIndex: 0, delta: 'Hello ' }),
      update({ type: 'text_delta', contentIndex: 0, delta: 'world' }),
    ]);
    expect(t.items.filter((i) => i.kind === 'assistant')).toHaveLength(1);
    expect(last(t, 'assistant').blocks).toEqual([{ type: 'text', text: 'Hello world' }]);
    t = apply(t, [update({ type: 'text_end', contentIndex: 0, content: 'Hello world!' })]);
    expect(last(t, 'assistant').blocks).toEqual([{ type: 'text', text: 'Hello world!' }]);
    t = apply(t, [{ type: 'message_end', message: assistantMessage([{ type: 'text', text: 'Hello world!' }]) }]);
    expect(last(t, 'assistant')).toMatchObject({ streaming: false, error: null, blocks: [{ type: 'text', text: 'Hello world!' }] });
    expect(t.streamKey).toBeNull();
  });

  it('builds thinking blocks from their deltas, before the text', () => {
    const t = apply(started(), [
      update({ type: 'thinking_start', contentIndex: 0 }),
      update({ type: 'thinking_delta', contentIndex: 0, delta: 'Maybe ' }),
      update({ type: 'thinking_delta', contentIndex: 0, delta: 'ls.' }),
      update({ type: 'thinking_end', contentIndex: 0, content: 'Maybe ls.' }),
      update({ type: 'text_delta', contentIndex: 1, delta: 'Done' }),
    ]);
    expect(last(t, 'assistant').blocks).toEqual([
      { type: 'thinking', text: 'Maybe ls.' },
      { type: 'text', text: 'Done' },
    ]);
  });

  it('fills blocks the stream skipped with pending ones', () => {
    const t = apply(started(), [update({ type: 'text_delta', contentIndex: 2, delta: 'x' })]);
    expect(last(t, 'assistant').blocks).toEqual([{ type: 'pending' }, { type: 'pending' }, { type: 'text', text: 'x' }]);
  });

  it('drops an update with no message_start (transcript.rs message_update)', () => {
    const before = empty();
    const t = apply(before, [update({ type: 'text_delta', contentIndex: 0, delta: 'mid' })]);
    expect(t.items).toBe(before.items);
  });

  it('a text_end or thinking_end replaces the block with its content, even an empty one', () => {
    const t = apply(started(), [
      update({ type: 'text_delta', contentIndex: 0, delta: 'Hel' }),
      update({ type: 'text_end', contentIndex: 0 }),
      update({ type: 'thinking_delta', contentIndex: 1, delta: 'hmm' }),
      update({ type: 'thinking_end', contentIndex: 1, content: 'hmm.' }),
    ]);
    expect(last(t, 'assistant').blocks).toEqual([
      { type: 'text', text: '' },
      { type: 'thinking', text: 'hmm.' },
    ]);
  });

  it('keeps the last usage that reported output while streaming, and the final message’s (transcript.rs last_usage)', () => {
    let t = apply(empty(), [
      { type: 'message_start', message: assistantMessage([]) },
      { type: 'message_end', message: assistantMessage([], { usage: { input: 5, output: 40 } }) },
      { type: 'message_start', message: assistantMessage([]) },
      { type: 'message_update', usage: { input: 0, output: 0 }, assistantMessageEvent: { type: 'text_start', contentIndex: 0 } },
    ]);
    expect(t.lastUsage).toEqual({ input: 5, output: 40, cacheRead: 0, cacheWrite: 0, cost: 0 });
    t = apply(t, [{ type: 'message_update', usage: { input: 10, output: 2, cost: { total: 0.5 } }, assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: 'x' } }]);
    expect(t.lastUsage).toEqual({ input: 10, output: 2, cacheRead: 0, cacheWrite: 0, cost: 0.5 });
    t = apply(t, [{ type: 'message_end', message: assistantMessage([], { usage: { input: 7, output: 12, cacheRead: 3 } }) }]);
    expect(t.lastUsage).toEqual({ input: 7, output: 12, cacheRead: 3, cacheWrite: 0, cost: 0 });
  });

  it('ends an assistant message with its error', () => {
    const t = apply(started(), [{ type: 'message_end', message: assistantMessage([], { stopReason: 'error', errorMessage: 'rate limited' }) }]);
    expect(last(t, 'assistant')).toMatchObject({ streaming: false, error: 'rate limited' });
  });

  it('a new assistant message closes the previous stream', () => {
    const t = apply(started(), [{ type: 'message_start', message: assistantMessage([]) }]);
    const assistants = t.items.filter((i): i is AssistantItem => i.kind === 'assistant');
    expect(assistants.map((a) => a.streaming)).toEqual([false, true]);
  });
});

describe('tools', () => {
  const run = () =>
    apply(empty(), [
      { type: 'agent_start' },
      { type: 'message_start', message: assistantMessage([]) },
      update({ type: 'toolcall_start', contentIndex: 0 }),
      update({ type: 'toolcall_end', contentIndex: 0, toolCall: toolCall('call_7', 'bash', { command: 'npm test' }) }),
      { type: 'message_end', message: assistantMessage([toolCall('call_7', 'bash', { command: 'npm test' })], { stopReason: 'toolUse' }) },
      { type: 'tool_execution_start', toolCallId: 'call_7', toolName: 'bash', args: { command: 'npm test' } },
    ]);

  it('goes running, updates its output, ends done with output and duration', () => {
    let t = run();
    expect(last(t, 'tool')).toMatchObject({ callId: 'call_7', name: 'bash', args: { command: 'npm test' }, status: 'running', output: '' });
    t = apply(t, [{ type: 'tool_execution_update', toolCallId: 'call_7', toolName: 'bash', args: {}, partialResult: { content: [{ type: 'text', text: 'running 3 tests' }], details: {} } }]);
    expect(last(t, 'tool')).toMatchObject({ status: 'running', output: 'running 3 tests' });
    t = apply(t, [{ type: 'tool_execution_end', toolCallId: 'call_7', toolName: 'bash', result: { content: [{ type: 'text', text: '3 passed' }, PNG], details: { exit: 0 } }, isError: false, durationMs: 1530 }]);
    expect(last(t, 'tool')).toMatchObject({ status: 'done', output: '3 passed', images: [{ mimeType: 'image/png', data: PNG.data }], details: { exit: 0 }, durationMs: 1530 });
  });

  it('ends failed on an error result', () => {
    const t = apply(run(), [{ type: 'tool_execution_end', toolCallId: 'call_7', toolName: 'bash', result: { content: [{ type: 'text', text: 'exit 1' }], details: {} }, isError: true, durationMs: 20 }]);
    expect(last(t, 'tool')).toMatchObject({ status: 'failed', output: 'exit 1', durationMs: 20 });
  });

  it('links the call block of its assistant message to its step', () => {
    const t = run();
    const block = last(t, 'assistant').blocks[0];
    expect(block).toEqual({ type: 'toolCall', callId: 'call_7', name: 'bash' });
    expect(t.items.filter((i): i is ToolItem => i.kind === 'tool' && i.callId === 'call_7')).toHaveLength(1);
  });

  it('a start for the snapshot’s open step (still running) continues it: one step, which its end finishes', () => {
    const messages = [userMessage('go'), assistantMessage([toolCall('call_9', 'read', { path: 'a.ts' })], { stopReason: 'toolUse' })];
    let t = load({ messages, state: { ...STATE, isStreaming: true } });
    const key = last(t, 'tool').key;
    t = apply(t, [{ type: 'tool_execution_start', toolCallId: 'call_9', toolName: 'read', args: { path: 'a.ts' } }]);
    expect(t.items.filter((i): i is ToolItem => i.kind === 'tool').map((s) => [s.key, s.status])).toEqual([[key, 'running']]);
    t = apply(t, [{ type: 'tool_execution_end', toolCallId: 'call_9', toolName: 'read', result: { content: [{ type: 'text', text: 'x' }] }, isError: false }]);
    expect(t.items.filter((i): i is ToolItem => i.kind === 'tool').map((s) => s.status)).toEqual(['done']);
  });

  it('adds a new step for a call the snapshot already holds; its end finishes the newest (transcript.rs apply)', () => {
    const messages = [userMessage('go'), assistantMessage([toolCall('call_9', 'read', { path: 'a.ts' })], { stopReason: 'toolUse' })];
    let t = load({ messages });
    t = apply(t, [{ type: 'tool_execution_start', toolCallId: 'call_9', toolName: 'read', args: { path: 'a.ts' } }]);
    const steps = t.items.filter((i): i is ToolItem => i.kind === 'tool');
    expect(steps.map((s) => s.status)).toEqual(['failed', 'running']);
    expect(new Set(t.items.map((i) => i.key)).size).toBe(t.items.length);
    t = apply(t, [{ type: 'tool_execution_end', toolCallId: 'call_9', toolName: 'read', result: { content: [{ type: 'text', text: 'x' }] }, isError: false }]);
    expect(t.items.filter((i): i is ToolItem => i.kind === 'tool').map((s) => s.status)).toEqual(['failed', 'done']);
  });

  it('a waiting gentle_ui call shows its partial details; other tools keep theirs for the end', () => {
    const surface = { id: 'r', version: 1, kind: 'review', title: 'Review', spec: { files: [] } };
    const t = apply(empty(), [
      { type: 'tool_execution_start', toolCallId: 'a', toolName: 'gentle_ui', args: { action: 'show' } },
      { type: 'tool_execution_start', toolCallId: 'b', toolName: 'bash', args: { command: 'ls' } },
      { type: 'tool_execution_update', toolCallId: 'a', partialResult: { content: [{ type: 'text', text: 'waiting' }], details: surface } },
      { type: 'tool_execution_update', toolCallId: 'b', partialResult: { content: [], details: { x: 1 } } },
    ]);
    const [a, b] = t.items as ToolItem[];
    expect([a.status, a.details, a.output]).toEqual(['running', surface, 'waiting']);
    expect(b.details).toBeNull();
  });

  it('ignores the end of a call it never saw', () => {
    const before = empty();
    const after = apply(before, [{ type: 'tool_execution_end', toolCallId: 'nope', toolName: 'bash', result: { content: [] }, isError: false }]);
    expect(after.items).toBe(before.items);
  });
});

describe('user messages', () => {
  it('echoes a sent prompt when its message_start arrives, with its images', () => {
    const t = apply(empty(), [{ type: 'message_start', message: userMessage('Fix the build', [PNG]) }]);
    expect(t.items).toEqual([{ kind: 'user', key: expect.any(String), text: 'Fix the build', images: [{ mimeType: 'image/png', data: PNG.data }], sentAt: expect.any(Number) }]);
  });

  it('accepts string content', () => {
    const t = apply(empty(), [{ type: 'message_start', message: { role: 'user', content: 'plain' } }]);
    expect(t.items[0]).toMatchObject({ kind: 'user', text: 'plain', images: [] });
  });

  it('does not echo the agent wake', () => {
    const t = apply(empty(), [{ type: 'message_start', message: userMessage(WAKE) }, { type: 'message_start', message: { role: 'user', content: WAKE } }]);
    expect(t.items).toEqual([]);
  });

  it('adds a visible custom message at its message_end', () => {
    const t = apply(empty(), [{ type: 'message_end', message: { role: 'custom', customType: 'gentle-agents.result', content: [{ type: 'text', text: 'answer' }], display: true } }]);
    expect(t.items[0]).toMatchObject({ kind: 'custom', customType: 'gentle-agents.result', text: 'answer', details: null });
  });
});

describe('questions', () => {
  it.each([
    [confirmRequest, { kind: 'confirm', title: 'Clear session?', message: 'All messages will be lost.', options: [], placeholder: '', prefill: '', timeout: 5000 }],
    [selectRequest, { kind: 'select', title: 'Allow dangerous command?', message: '', options: ['Allow', 'Block'], timeout: 10000 }],
    [inputRequest, { kind: 'input', title: 'Enter a value', placeholder: 'type something...', timeout: null }],
    [editorRequest, { kind: 'editor', title: 'Edit some text', prefill: 'Line 1\nLine 2' }],
  ])('extension_ui_request %# opens a question and resolved closes it', (request, expected) => {
    let t = apply(empty(), [request]);
    expect(t.questions).toHaveLength(1);
    expect(t.questions[0]).toMatchObject({ id: request.id, state: 'open', error: '', ...expected });
    t = resolveQuestion(t, String(request.id));
    expect(t.questions).toEqual([]);
  });

  it('opens a question once', () => {
    const t = apply(empty(), [confirmRequest, confirmRequest]);
    expect(t.questions).toHaveLength(1);
  });

  it('an answer leaves the question answered and adds nothing to the transcript (the desktop keeps no trail)', () => {
    const asked = apply(empty(), [confirmRequest, selectRequest, inputRequest]);
    const t = recordAnswer(asked, 'q-confirm');
    expect(t.questions.find((q) => q.id === 'q-confirm')?.state).toBe('answered');
    expect(t.items).toBe(asked.items);
  });

  it('tracks the sending state and error of an answer', () => {
    let t = apply(empty(), [confirmRequest]);
    t = setQuestionState(t, 'q-confirm', { state: 'sending', error: '' });
    expect(t.questions[0]).toMatchObject({ state: 'sending', error: '' });
    t = setQuestionState(t, 'q-confirm', { state: 'open', error: 'not connected' });
    expect(t.questions[0]).toMatchObject({ state: 'open', error: 'not connected' });
  });

  it('a notify request adds nothing to the transcript itself (the session gathers it, events.rs handle_ui)', () => {
    const before = empty();
    const t = apply(before, [
      { type: 'extension_ui_request', id: 'n1', method: 'notify', message: 'Saved', notifyType: 'info' },
      { type: 'extension_ui_request', id: 'n3', method: 'notify', message: 'Broke', notifyType: 'error' },
    ]);
    expect(t.items).toBe(before.items);
    expect(t.questions).toEqual([]);
  });

  it('commandOutput adds one result card with its notices (transcript.rs command_output)', () => {
    const t = addCommandOutput(empty(), '/gentle:doctor', [{ tone: 'info', text: 'ok' }, { tone: 'bad', text: 'broke' }]);
    expect(t.items).toEqual([{ kind: 'commandOutput', key: expect.any(String), command: '/gentle:doctor', notices: [{ tone: 'info', text: 'ok' }, { tone: 'bad', text: 'broke' }] }]);
    expect(addNotice(t, 'bad', 'x').items.at(-1)).toMatchObject({ kind: 'notice', tone: 'bad', text: 'x' });
  });
});

describe('other records', () => {
  it('queue_update replaces the queue with steering then follow-up, each with its queue (message_queue.rs parse)', () => {
    let t = apply(empty(), [{ type: 'queue_update', steering: ['stop that', 1], followUp: ['then this'] }]);
    expect(t.agent.queue).toEqual([
      { kind: 'steering', text: 'stop that' },
      { kind: 'followUp', text: 'then this' },
    ]);
    t = apply(t, [{ type: 'queue_update', steering: [], followUp: [] }]);
    expect(t.agent.queue).toEqual([]);
  });

  it('a settled turn leaves nothing queued, even without its queue_update (events.rs 243-246)', () => {
    let t = apply(empty(), [{ type: 'agent_start' }, { type: 'queue_update', steering: ['a'], followUp: ['b'] }]);
    expect(t.agent.queue).toHaveLength(2);
    t = apply(t, [{ type: 'agent_end', messages: [] }]);
    // Retries and compaction may still follow agent_end: the queue waits.
    expect(t.agent.queue).toHaveLength(2);
    t = apply(t, [{ type: 'agent_settled' }]);
    expect(t.agent.queue).toEqual([]);
    expect(t.agent.working).toBe(false);
  });

  it('a snapshot keeps the queue while the turn runs and drops it once the turn has settled (back from the background)', () => {
    const queued = apply(empty(), [{ type: 'agent_start' }, { type: 'queue_update', steering: ['a'], followUp: [] }]);
    const running = loadSnapshot(snapshot({ state: { ...STATE, isStreaming: true } }), { now: T0, previous: queued });
    expect(running.agent.queue).toEqual([{ kind: 'steering', text: 'a' }]);
    // The turn ended while detached: Pi delivered the queue; its queue_update never reached us.
    const settled = loadSnapshot(snapshot({ state: { ...STATE, isStreaming: false } }), { now: T0, previous: queued });
    expect(settled.agent.queue).toEqual([]);
  });

  it('compaction_start adds a notice', () => {
    const t = apply(empty(), [{ type: 'compaction_start', reason: 'threshold' }]);
    expect(t.items[0]).toMatchObject({ kind: 'notice', tone: 'info', text: 'Compacting context…' });
  });

  it('compaction_end says how it ended (transcript.rs apply)', () => {
    const t = apply(empty(), [
      { type: 'compaction_end', errorMessage: 'Compaction failed: no model' },
      { type: 'compaction_end', errorMessage: 'too big' },
      { type: 'compaction_end', aborted: true },
      { type: 'compaction_end', result: { tokensBefore: 200000, estimatedTokensAfter: 1500 } },
      { type: 'compaction_end', result: { tokensBefore: 999 } },
      { type: 'compaction_end', result: {} },
    ]);
    expect(t.items.map((i) => i.kind === 'notice' && [i.tone, i.text])).toEqual([
      ['bad', 'Compaction failed: no model'],
      ['bad', 'Compaction failed: too big'],
      ['info', 'Compaction cancelled'],
      ['info', 'Context compacted from 200k to ~1.5k'],
      ['info', 'Context compacted from 999'],
    ]);
  });

  it('formats tokens as the desktop does (transcript.rs format_tokens)', () => {
    expect([999, 200_000, 1_500, 1_000_000, 2_340_000].map(formatTokens)).toEqual(['999', '200k', '1.5k', '1M', '2.3M']);
  });

  it('extension_error adds an error notice', () => {
    const t = apply(empty(), [{ type: 'extension_error', extensionPath: '/x.ts', event: 'tool_call', error: 'boom' }]);
    expect(t.items[0]).toMatchObject({ kind: 'notice', tone: 'bad', text: 'Extension error (tool_call): boom' });
  });

  it('auto retries add notices', () => {
    const t = apply(empty(), [
      { type: 'auto_retry_start', attempt: 1, maxAttempts: 3, delayMs: 2000, errorMessage: 'overloaded' },
      { type: 'auto_retry_end', success: false, attempt: 3, finalError: 'gave up' },
      { type: 'auto_retry_end', success: true, attempt: 2 },
      { type: 'auto_retry_start', attempt: 2, maxAttempts: 3 },
    ]);
    expect(t.items.map((i) => i.kind === 'notice' && [i.tone, i.text])).toEqual([
      ['warn', 'Retrying (1/3): overloaded'],
      ['bad', 'gave up'],
      ['warn', 'Retrying (2/3): provider error'],
    ]);
  });

  it('thinking_level_changed updates the level', () => {
    expect(apply(empty(), [{ type: 'thinking_level_changed', level: 'high' }]).agent.thinkingLevel).toBe('high');
  });

  it('ignores an unknown record without throwing, and counts it', () => {
    const before = empty();
    const after = apply(before, [{ type: 'something_new', x: 1 }, { type: 'something_new' }, { nope: true }, null as unknown as Record<string, unknown>]);
    expect(after.items).toBe(before.items);
    expect(after.diagnostics).toEqual({ ignored: 4, ignoredTypes: { something_new: 2, '?': 2 } });
  });
});

describe('identity', () => {
  it('an event changes only the item it is about', () => {
    let t = load({ state: { ...STATE, isStreaming: true } });
    t = apply(t, [{ type: 'message_start', message: assistantMessage([]) }]);
    const before = t.items;
    t = apply(t, [update({ type: 'text_delta', contentIndex: 0, delta: 'hi' })]);
    expect(t.items).not.toBe(before);
    expect(t.items.length).toBe(before.length);
    t.items.slice(0, -1).forEach((item, i) => expect(item).toBe(before[i]));
    expect(t.items.at(-1)).not.toBe(before.at(-1));
    expect(t.items.at(-1)?.key).toBe(before.at(-1)?.key);
  });

  it('a record that changes no item keeps the item list', () => {
    const t = load();
    expect(apply(t, [{ type: 'queue_update', steering: ['a'], followUp: [] }]).items).toBe(t.items);
    expect(apply(t, [{ type: 'agent_start' }]).items).toBe(t.items);
    expect(apply(t, [confirmRequest]).items).toBe(t.items);
  });

  it('a new question leaves the other questions equal', () => {
    const t = apply(empty(), [confirmRequest]);
    const next = apply(t, [selectRequest]);
    expect(next.questions[0]).toBe(t.questions[0]);
  });

  it('the empty transcript is not loaded', () => {
    expect(emptyTranscript()).toMatchObject({ loaded: false, items: [], questions: [] });
  });
});
