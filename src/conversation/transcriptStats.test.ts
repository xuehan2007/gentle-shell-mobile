import { describe, expect, it } from '@jest/globals';

import { applyRecord, emptyTranscript, loadSnapshot, type TranscriptState } from './transcript';

const T0 = 1_765_000_000_000;

function snapshot(extra: Record<string, unknown> = {}) {
  return { messages: [], state: { isStreaming: false }, questions: [], ...extra };
}

describe('send time and answer stats across a reload', () => {
  it('keeps the send time of a user message from its timestamp', () => {
    const t = loadSnapshot(
      snapshot({ messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }], timestamp: T0 }] }),
      { now: T0 },
    );
    expect(t.items[0]).toMatchObject({ kind: 'user', text: 'hi', sentAt: T0 });
  });

  it('finds an answer stats by its timestamp when the snapshot is reloaded', () => {
    let t: TranscriptState = emptyTranscript();
    t = applyRecord(t, { type: 'agent_start' }, T0);
    t = applyRecord(t, { type: 'message_start', message: { role: 'assistant', content: [], timestamp: T0 } }, T0);
    t = applyRecord(
      t,
      { type: 'message_update', usage: { input: 1, output: 10 }, assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: 'hello' } },
      T0 + 500,
    );
    t = applyRecord(
      t,
      {
        type: 'message_end',
        message: { role: 'assistant', content: [{ type: 'text', text: 'hello' }], usage: { input: 1, output: 10 }, timestamp: T0 + 1000 },
      },
      T0 + 1000,
    );
    // The whole turn's stats are written when the turn settles, as the desktop does.
    t = applyRecord(t, { type: 'agent_settled' }, T0 + 1200);
    expect(t.items[0]).toMatchObject({ kind: 'assistant', stats: { durationMs: 1200 } });
    expect((t.items[0] as { stats: { tokPerSec: number } }).stats.tokPerSec).toBeGreaterThan(0);
    const stamp = (t.items[0] as { stamp?: number }).stamp;
    expect(stamp).toBe(T0 + 1000);

    // A fresh window (what a re-attach builds) finds the stats by that stamp.
    const reloaded = loadSnapshot(
      snapshot({
        messages: [
          { role: 'assistant', content: [{ type: 'text', text: 'hello' }], usage: { input: 1, output: 10 }, timestamp: T0 + 1000 },
        ],
      }),
      { now: T0 + 5000, previous: t },
    );
    expect(reloaded.items[0]).toMatchObject({ kind: 'assistant', stats: { durationMs: 1200 } });
  });

  it('times a turn already running from the last message the user sent', () => {
    const t = loadSnapshot(
      snapshot({
        messages: [{ role: 'user', content: 'go', timestamp: T0 }],
        state: { isStreaming: true },
      }),
      { now: T0 + 40_000 },
    );
    expect(t.agent.startedAt).toBe(T0);
    expect(t.turnStartedAt).toBe(T0);
  });
});
