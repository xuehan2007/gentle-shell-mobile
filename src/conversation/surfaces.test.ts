import { formDetails, tableDetails } from '../genui/testing/fixtures';
import { FakeClock } from '../testing/fakeClock';
import { eventCardTitle, genuiRow, selectSurfaces, SURFACE_ANSWER_LIMIT_MS, surfaceOutcome, SurfaceSends } from './surfaces';
import { assistantMessage, SESSION, toolCall } from './testFixtures';
import { loadSnapshot } from './transcript';
import type { CustomItem, Item, ToolItem } from './types';

const tool = (callId: string, details: unknown, extra: Partial<ToolItem> = {}): ToolItem => ({
  kind: 'tool',
  key: `tool-${callId}`,
  callId,
  name: 'gentle_ui',
  args: {},
  status: 'done',
  output: '',
  images: [],
  details,
  durationMs: null,
  ...extra,
});
const edit = (key: string, details: unknown): CustomItem => ({ kind: 'custom', key, customType: 'gentle-ui.event', text: 'The user edited', details });
const user: Item = { kind: 'user', key: 'user-0', text: 'go', images: [] };
const v = <T extends object>(details: T, version: number, extra: Record<string, unknown> = {}) => ({ ...details, version, ...extra });

describe('selectSurfaces (features/genui/mod.rs GenUi::sync 292-381)', () => {
  it('show then update keeps one surface at its latest version, drawn at its latest call', () => {
    const surfaces = selectSurfaces([tool('c1', v(tableDetails, 1)), user, tool('c2', v(tableDetails, 2, { title: 'Options v2' }))]);
    expect(surfaces).toHaveLength(1);
    expect(surfaces[0]).toMatchObject({ id: 'options', anchor: 'tool-c2', version: 2, closed: false, error: null });
    expect((surfaces[0].details as { title: string }).title).toBe('Options v2');
  });

  it('the latest version is the last one in the conversation, whatever its number', () => {
    const [s] = selectSurfaces([tool('c1', v(tableDetails, 3)), tool('c2', v(tableDetails, 2))]);
    expect(s).toMatchObject({ version: 2, anchor: 'tool-c2' });
  });

  it('a call still running (its args name the id) is the home: it draws while the new version comes', () => {
    const [s] = selectSurfaces([tool('c1', v(tableDetails, 1)), tool('c2', null, { status: 'running', args: { action: 'update', id: 'options' } })]);
    expect(s).toMatchObject({ anchor: 'tool-c2', version: 1 });
  });

  it('a waiting call with partial details is a version (a review waiting for decisions)', () => {
    const [s] = selectSurfaces([tool('c1', v(tableDetails, 4), { status: 'running' })]);
    expect(s).toMatchObject({ anchor: 'tool-c1', version: 4 });
  });

  it('a closed surface is closed, with no card', () => {
    const [s] = selectSurfaces([tool('c1', v(tableDetails, 1)), tool('c2', { id: 'options', version: 2, kind: 'table', title: 'Options', closed: true })]);
    expect(s).toMatchObject({ anchor: 'tool-c2', version: 2, closed: true });
  });

  it('two ids give two surfaces', () => {
    const surfaces = selectSurfaces([tool('c1', v(formDetails, 1)), tool('c2', v(tableDetails, 1)), tool('c3', v(formDetails, 2))]);
    expect(surfaces.map((x) => [x.id, x.anchor, x.version])).toEqual([
      ['setup', 'tool-c3', 2],
      ['options', 'tool-c2', 1],
    ]);
  });

  it("an invalid spec gives parseSurface's error", () => {
    const [s] = selectSurfaces([tool('c1', { id: 'bad', version: 1, kind: 'table', title: 'Bad', spec: { rows: [] } })]);
    expect(s).toMatchObject({ id: 'bad', anchor: 'tool-c1', error: 'The table spec needs a "columns" list.' });
  });

  it('only gentle_ui calls and gentle-ui.event messages carry versions', () => {
    expect(selectSurfaces([tool('c3', { kind: 'table' }), tool('c4', v(tableDetails, 1), { name: 'bash' })])).toEqual([]);
  });

  it("takes the user's edit as a version, still drawn at the call; an inserted template lives at its message", () => {
    const surfaces = selectSurfaces([
      tool('c1', v(formDetails, 1)),
      edit('custom-1', v(formDetails, 2, { spec: { ...formDetails.spec, submitted: true }, changes: [], summary: [] })),
      edit('custom-2', { request: 'docs', surface: 'setup', kind: 'form', version: 2 }),
    ]);
    expect(surfaces).toEqual([expect.objectContaining({ anchor: 'tool-c1', version: 2 })]);
    const inserted = selectSurfaces([edit('custom-3', v(tableDetails, 1, { inserted: true }))]);
    expect(inserted).toEqual([expect.objectContaining({ id: 'options', anchor: 'custom-3' })]);
  });

  it('reads the surfaces of a loaded snapshot', () => {
    const state = loadSnapshot(
      {
        type: 'snapshot',
        session: SESSION,
        messages: [
          assistantMessage([toolCall('ui-1', 'gentle_ui', { action: 'show', id: 'setup' })]),
          { role: 'toolResult', toolCallId: 'ui-1', toolName: 'gentle_ui', content: [{ type: 'text', text: 'Shown' }], isError: false, details: formDetails },
        ],
      },
      { now: 0 },
    );
    expect(selectSurfaces(state.items).map((x) => [x.id, x.anchor])).toEqual([['setup', 'tool-ui-1']]);
  });
});

describe('genuiRow (features/genui/mod.rs render_tool 630-660, view.rs rows)', () => {
  it('what a gentle_ui call that is not a live card shows', () => {
    const items = [
      tool('c1', v(tableDetails, 1)),
      tool('c2', v(tableDetails, 2)),
      tool('c3', null, { status: 'running', args: { kind: 'chart', title: 'Sales' } }),
      tool('c4', null, { status: 'failed', output: 'bad spec', args: { kind: 'form' } }),
    ];
    const entries = selectSurfaces(items);
    expect(items.map((i) => genuiRow(i as ToolItem, entries))).toEqual([
      { kind: 'superseded', title: 'Options', text: 'v1 · updated below' },
      null,
      { kind: 'drawing', title: 'Sales', text: 'Drawing…' },
      { kind: 'failed', title: 'Form', text: 'bad spec' },
    ]);
    const closed = [tool('c1', v(tableDetails, 1)), tool('c2', { id: 'options', version: 2, kind: 'table', title: 'Options', closed: true })];
    const closedEntries = selectSurfaces(closed);
    expect(closed.map((i) => genuiRow(i as ToolItem, closedEntries))).toEqual([
      { kind: 'superseded', title: 'Options', text: 'v1 · updated below' },
      { kind: 'closed', title: 'Options', text: 'closed by the agent' },
    ]);
  });
});

describe('eventCardTitle (genui/view.rs event_card 1356-1410)', () => {
  it('names what the user did with the surface', () => {
    expect(eventCardTitle({ title: 'Setup', kind: 'form' })).toBe('You edited Setup');
    expect(eventCardTitle({ title: 'Diff', kind: 'review' })).toBe('You reviewed Diff');
    expect(eventCardTitle({ title: 'Page', kind: 'html' })).toBe('You, from Page');
    expect(eventCardTitle({ title: 'Board', kind: 'kanban', inserted: true })).toBe('You inserted Board from a template');
    expect(eventCardTitle({ request: 'docs', title: 'Flow', format: 'md' })).toBe('You asked to add Flow to the docs · as md');
    expect(eventCardTitle({ kind: 'diagram' })).toBe('You edited Diagram');
  });
});

describe('surfaceOutcome', () => {
  const widget = (lines: unknown) => ({ type: 'extension_ui_request', id: 'w', method: 'setWidget', widgetKey: 'gentle-ui.outcome', widgetLines: lines });

  it('reads the extension answer to an event', () => {
    expect(surfaceOutcome(widget([JSON.stringify({ id: 'setup', version: 1, ok: true, current: 2 })]))).toEqual({ id: 'setup', version: 1, ok: true, error: '' });
    expect(surfaceOutcome(widget([JSON.stringify({ id: 'setup', version: 1, ok: false, error: 'changed meanwhile' })]))).toEqual({
      id: 'setup',
      version: 1,
      ok: false,
      error: 'changed meanwhile',
    });
    expect(surfaceOutcome(widget([JSON.stringify({ id: 'setup', ok: false })]))?.error).toBe('the extension rejected the edits');
  });

  it('is null for anything else, and for the widget being cleared', () => {
    expect(surfaceOutcome(widget(undefined))).toBeNull();
    expect(surfaceOutcome({ ...widget(['{"id":"x","ok":true}']), widgetKey: 'other' })).toBeNull();
    expect(surfaceOutcome(widget(['not json']))).toBeNull();
    expect(surfaceOutcome({ type: 'agent_start' })).toBeNull();
  });
});

describe('SurfaceSends', () => {
  const event = (id: string, version: number) => ({ id, version, kind: 'form' as const, changes: [{ op: 'submit' }], summary: ['Submitted the form'], spec: {} });
  const deferred = () => {
    let resolve!: () => void;
    let reject!: (e: Error) => void;
    const promise = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };

  it('sends the event prompt, waits, and clears on the next version', async () => {
    const sent: string[] = [];
    const d = deferred();
    const sends = new SurfaceSends((text) => {
      sent.push(text);
      return d.promise;
    });
    void sends.send(event('setup', 1));
    expect(sent).toEqual([`/gentle-ui:event ${JSON.stringify({ id: 'setup', version: 1, changes: [{ op: 'submit' }], summary: ['Submitted the form'], spec: {} })}`]);
    expect(sends.status('setup')).toEqual({ state: 'sending' });
    d.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(sends.status('setup')).toEqual({ state: 'waiting' });
    sends.versions(new Map([['setup', 1]]));
    expect(sends.status('setup')).toEqual({ state: 'waiting' });
    sends.versions(new Map([['setup', 2]]));
    expect(sends.status('setup')).toBeUndefined();
  });

  it('clears on an ok outcome; a rejected one fails with its error and retries the same text', async () => {
    const sent: string[] = [];
    const sends = new SurfaceSends(async (text) => void sent.push(text));
    await sends.send(event('setup', 1));
    sends.outcome({ id: 'setup', version: 1, ok: true, error: '' });
    expect(sends.status('setup')).toBeUndefined();

    await sends.send(event('setup', 1));
    sends.outcome({ id: 'other', version: 1, ok: false, error: 'no' });
    expect(sends.status('setup')?.state).toBe('waiting');
    sends.outcome({ id: 'setup', version: 1, ok: false, error: 'changed meanwhile' });
    expect(sends.status('setup')).toEqual({ state: 'failed', error: 'changed meanwhile' });
    await sends.retry('setup');
    expect(sent).toHaveLength(3);
    expect(sent[2]).toBe(sent[1]);
    expect(sends.status('setup')).toEqual({ state: 'waiting' });
  });

  it('a failed send fails with its message', async () => {
    const sends = new SurfaceSends(async () => {
      throw new Error('not connected');
    });
    await sends.send(event('setup', 1));
    expect(sends.status('setup')).toEqual({ state: 'failed', error: 'Not sent: not connected' });
  });

  it('tells its listeners of each change', async () => {
    const sends = new SurfaceSends(async () => undefined);
    const seen: string[] = [];
    sends.subscribe(() => seen.push(sends.status('setup')?.state ?? 'none'));
    await sends.send(event('setup', 1));
    sends.versions(new Map([['setup', 2]]));
    expect(seen).toEqual(['sending', 'waiting', 'none']);
  });

  describe('an answer that never comes', () => {
    const NO_ANSWER = { state: 'failed', error: 'No answer arrived. The agent may already have your edit.' };
    const waitingSends = async (...ids: string[]) => {
      const clock = new FakeClock();
      const sent: string[] = [];
      const sends = new SurfaceSends(async (text) => void sent.push(text), clock);
      for (const id of ids) await sends.send(event(id, 1));
      const seen: string[] = [];
      sends.subscribe(() => seen.push(sends.status('setup')?.state ?? 'none'));
      return { clock, sent, sends, seen };
    };

    it('fails after the limit, not before, and Retry sends the same text with a whole new limit', async () => {
      expect(SURFACE_ANSWER_LIMIT_MS).toBe(15000);
      const { clock, sent, sends, seen } = await waitingSends('setup');
      clock.advance(14999);
      expect(sends.status('setup')).toEqual({ state: 'waiting' });
      clock.advance(1);
      expect(sends.status('setup')).toEqual(NO_ANSWER);
      expect(seen).toEqual(['failed']);
      await sends.retry('setup');
      expect(sent).toEqual([sent[0], sent[0]]);
      clock.advance(14999);
      expect(sends.status('setup')).toEqual({ state: 'waiting' });
      clock.advance(1);
      expect(sends.status('setup')).toEqual(NO_ANSWER);
    });

    it('a late acceptance clears the error, a late refusal shows its own, another version leaves it', async () => {
      const { clock, sends, seen } = await waitingSends('setup');
      clock.advance(15000);
      sends.outcome({ id: 'setup', version: 2, ok: true, error: '' });
      expect(sends.status('setup')).toEqual(NO_ANSWER);
      sends.outcome({ id: 'setup', version: 1, ok: false, error: 'changed meanwhile' });
      expect(sends.status('setup')).toEqual({ state: 'failed', error: 'changed meanwhile' });
      sends.outcome({ id: 'setup', version: 1, ok: true, error: '' });
      expect(sends.status('setup')).toBeUndefined();
      expect(seen).toEqual(['failed', 'failed', 'none']);
    });

    it('a retry of an edit the agent had accepted ends on its new version, whatever the stale answer said', async () => {
      const { clock, sends } = await waitingSends('setup');
      clock.advance(15000);
      await sends.retry('setup');
      const stale = { id: 'setup', version: 1, ok: false, error: 'The agent changed this form meanwhile (now v2); review your edits on it and send again.' };
      sends.outcome(stale);
      expect(sends.status('setup')).toEqual({ state: 'failed', error: stale.error });
      sends.versions(new Map([['setup', 2]]));
      expect(sends.status('setup')).toBeUndefined();
      sends.outcome(stale);
      expect(sends.status('setup')).toBeUndefined();
    });

    it('a newer version clears the error of the limit', async () => {
      const { clock, sends } = await waitingSends('setup');
      clock.advance(15000);
      sends.versions(new Map([['setup', 2]]));
      expect(sends.status('setup')).toBeUndefined();
    });

    it('losing the attachment fails every waiting surface at once, and only those', async () => {
      const { clock, sends, seen } = await waitingSends('setup', 'other', 'refused');
      sends.outcome({ id: 'refused', version: 1, ok: false, error: 'no' });
      seen.length = 0;
      sends.detached();
      expect(sends.status('setup')).toEqual(NO_ANSWER);
      expect(sends.status('other')).toEqual(NO_ANSWER);
      expect(sends.status('refused')).toEqual({ state: 'failed', error: 'no' });
      expect(seen).toEqual(['failed']);
      expect(clock.pending).toBe(0);
      sends.detached();
      expect(seen).toEqual(['failed']);
    });

    it('every end of the wait clears its timer: an answer, a refusal, a newer version, dispose', async () => {
      const { clock, sends } = await waitingSends('a', 'b', 'c', 'd', 'e');
      expect(clock.pending).toBe(5);
      sends.outcome({ id: 'a', version: 1, ok: true, error: '' });
      sends.outcome({ id: 'b', version: 1, ok: false, error: 'no' });
      sends.versions(new Map([['c', 2]]));
      expect(clock.pending).toBe(2);
      sends.dispose();
      expect(clock.pending).toBe(0);
    });

    it('a prompt answered after dispose starts no timer', async () => {
      const clock = new FakeClock();
      const d = deferred();
      const sends = new SurfaceSends(() => d.promise, clock);
      const sending = sends.send(event('setup', 1));
      sends.dispose();
      d.resolve();
      await sending;
      expect(clock.pending).toBe(0);
      expect(sends.status('setup')).toBeUndefined();
    });
  });
});
