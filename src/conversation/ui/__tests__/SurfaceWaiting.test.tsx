import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { systemClock } from '../../../relay/clock';
import { fakeRelay, pump } from '../../../testing/relayHarness';
import { fakeAppState, type FakeAppState } from '../../../ui/testKeyboard';
import { ConversationView } from '../ConversationView';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));

const LIMIT_MS = 15000;
const NO_ANSWER = 'No answer arrived. The agent may already have your edit.';
const WAITING = 'Sent · waiting for the agent';
const form = (version: number) => ({
  id: 'setup',
  version,
  kind: 'form',
  title: `Setup v${version}`,
  spec: { fields: [{ id: 'ci', type: 'checkbox', label: 'CI' }], submitLabel: 'Create', ...(version > 1 ? { submitted: true } : {}) },
});

let app: FakeAppState;
beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
  app = fakeAppState();
});
afterEach(() => {
  app.restore();
  jest.useRealTimers();
});

async function submitted() {
  const relay = fakeRelay({ sessions: [{ id: 's-1', title: 'Shop', cwd: '/shop', state: 'idle', since: 1 }] });
  const { messages } = relay.host.conversation('s-1');
  messages.push(
    { role: 'assistant', content: [{ type: 'toolCall', id: 'ui-1', name: 'gentle_ui', arguments: { action: 'show', id: 'setup' } }], stopReason: 'toolUse' },
    { role: 'toolResult', toolCallId: 'ui-1', toolName: 'gentle_ui', content: [{ type: 'text', text: 'Shown' }], isError: false, details: form(1) },
  );
  await pump();
  const view = await render(<ConversationView relay={relay.client} sessionId="s-1" title="Shop" machineName="Workstation" onBack={() => undefined} />);
  await pump();
  await fireEvent.press(screen.getByText('Create'));
  await pump();
  const accepted = () => messages.push({ role: 'custom', customType: 'gentle-ui.event', display: true, content: 'The user edited', details: form(2) });
  const outcome = async (line: Record<string, unknown>) => {
    await act(async () =>
      relay.conn().deliver({
        type: 'event',
        session: 's-1',
        record: { type: 'extension_ui_request', id: 'w', method: 'setWidget', widgetKey: 'gentle-ui.outcome', widgetLines: [JSON.stringify({ id: 'setup', version: 1, ...line })] },
      }),
    );
    await pump();
  };
  const events = () => relay.commands().filter((c) => String(c.message ?? '').startsWith('/gentle-ui:event '));
  return { relay, view, accepted, outcome, events };
}

const wait = async (ms: number) => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
  await pump();
};

describe('a card whose answer never comes', () => {
  it('says so after 15 s, Retry sends the same edit, and a late acceptance clears it', async () => {
    const { outcome, events } = await submitted();
    expect(screen.getAllByText(WAITING).length).toBeGreaterThan(0);
    await wait(LIMIT_MS);
    expect(screen.getByText(NO_ANSWER)).toBeTruthy();
    expect(screen.queryByText(WAITING)).toBeNull();
    await fireEvent.press(screen.getByLabelText('Retry sending'));
    await pump();
    expect(events()).toHaveLength(2);
    expect(events()[1]).toEqual(events()[0]);
    expect(screen.queryByText(NO_ANSWER)).toBeNull();
    await wait(LIMIT_MS);
    expect(screen.getByText(NO_ANSWER)).toBeTruthy();
    await outcome({ ok: true, current: 2 });
    expect(screen.queryByText(NO_ANSWER)).toBeNull();
    expect(screen.queryByLabelText('Retry sending')).toBeNull();
  });

  it('fails when the app goes to the background; back with the edit accepted, the new version shows no error', async () => {
    const { accepted } = await submitted();
    await app.set('background');
    await pump();
    expect(screen.getByText(NO_ANSWER)).toBeTruthy();
    expect(screen.getByLabelText('Retry sending')).toBeTruthy();
    accepted();
    await app.set('active');
    await pump();
    expect(screen.getByText('Setup v2')).toBeTruthy();
    expect(screen.queryByText(NO_ANSWER)).toBeNull();
    expect(screen.queryByLabelText('Retry sending')).toBeNull();
  });

  it('fails when the connection drops', async () => {
    const { relay } = await submitted();
    await act(async () => relay.host.dropAll());
    await pump();
    expect(screen.getByText(NO_ANSWER)).toBeTruthy();
    expect(screen.getByLabelText('Retry sending')).toBeTruthy();
  });

  it('leaves no timer when the view goes', async () => {
    const set = jest.spyOn(systemClock, 'setTimeout');
    const clear = jest.spyOn(systemClock, 'clearTimeout');
    const running = () => {
      const cleared = new Set(clear.mock.calls.map(([handle]) => handle));
      return set.mock.results.filter((made, i) => set.mock.calls[i][1] === LIMIT_MS && !cleared.has(made.value));
    };
    try {
      const { view } = await submitted();
      expect(running()).toHaveLength(1);
      await view.unmount();
      expect(running()).toHaveLength(0);
    } finally {
      set.mockRestore();
      clear.mockRestore();
    }
  });
});
