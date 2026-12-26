import { answers as answersAtWire, silentRelay } from '../../testing/relayHarness';
import { RelayRequestError } from '../client';
import type { RelayClient } from '../client';
import { TOOLS_HELLO } from '../fakeToolsSample';
import { attachTerminal, closeTerminal, listTerminals, openTerminal, resizeTerminal, sendTerminalInput } from '../terminals';

/** A client whose host offers every tool (less `off`) and answers nothing: the test answers. */
const connected = (off: Record<string, false> = {}) => silentRelay({ hello: { ...TOOLS_HELLO, ...off } });

const answers = <T>(call: (c: RelayClient) => Promise<T>, sent: Record<string, unknown>, answer: (id: string) => Record<string, unknown>, expected: T) =>
  answersAtWire(call, sent, answer, expected, TOOLS_HELLO);

describe('terminals', () => {
  it('terminal_open answers terminal_opened with its terminal', () =>
    answers(
      (c) => openTerminal(c, '/home/me/shop', 24, 80),
      { type: 'terminal_open', cwd: '/home/me/shop', rows: 24, cols: 80 },
      (id) => ({ type: 'terminal_opened', id, terminal: 't-1' }),
      't-1',
    ));

  it.each([[undefined], [null], [''], [7]])('a terminal_opened whose terminal is %j is an error', async (terminal) => {
    const relay = await connected();
    const open = openTerminal(relay.client, '~', 24, 80);
    relay.conn().deliver({ type: 'terminal_opened', id: relay.last()!.id, ...(terminal === undefined ? {} : { terminal }) });
    await expect(open).rejects.toMatchObject({ kind: 'host', message: 'the server sent an invalid reply' });
  });

  it('terminal_list answers terminals', () =>
    answers(
      (c) => listTerminals(c),
      { type: 'terminal_list' },
      (id) => ({ type: 'terminals', id, terminals: [{ terminal: 't-1', cwd: '/home/me' }, { terminal: 7 }] }),
      [{ terminal: 't-1', cwd: '/home/me' }],
    ));

  it('terminal_attach answers terminal_attached', () =>
    answers(
      (c) => attachTerminal(c, 't-1'),
      { type: 'terminal_attach', terminal: 't-1' },
      (id) => ({ type: 'terminal_attached', id, terminal: 't-1' }),
      undefined,
    ));

  it('terminal_close answers terminal_closed', () =>
    answers(
      (c) => closeTerminal(c, 't-1'),
      { type: 'terminal_close', terminal: 't-1' },
      (id) => ({ type: 'terminal_closed', id, terminal: 't-1' }),
      undefined,
    ));

  it('sends input (base64) and resize without waiting for an answer', async () => {
    const relay = await connected();
    sendTerminalInput(relay.client, 't-1', 'bHMNCg==');
    expect(relay.last()).toEqual({ type: 'terminal_input', id: expect.any(String), terminal: 't-1', data: 'bHMNCg==' });
    resizeTerminal(relay.client, 't-1', 30, 100);
    expect(relay.last()).toEqual({ type: 'terminal_resize', id: expect.any(String), terminal: 't-1', rows: 30, cols: 100 });
  });

  it('passes the attach answer and the output to subscribers, in order', async () => {
    const relay = await connected();
    const heard: string[] = [];
    relay.client.subscribe((m) => heard.push(String(m.type)));
    void attachTerminal(relay.client, 't-1');
    relay.conn().deliver({ type: 'terminal_attached', id: relay.last()!.id, terminal: 't-1' });
    relay.conn().deliver({ type: 'terminal_output', terminal: 't-1', data: 'aGk=' });
    relay.conn().deliver({ type: 'terminal_exit', terminal: 't-1' });
    expect(heard).toEqual(['terminal_attached', 'terminal_output', 'terminal_exit']);
  });

  it('rejects with the host’s error of its id', async () => {
    const relay = await connected();
    const attach = attachTerminal(relay.client, 't-9');
    relay.conn().deliver({ type: 'error', id: relay.last()!.id, message: 'no such terminal' });
    await expect(attach).rejects.toMatchObject({ kind: 'host', message: 'no such terminal' });
  });
});

describe('terminals refused when the host does not offer terminalSessions', () => {
  const cases: [string, (c: RelayClient) => Promise<unknown>][] = [
    ['open', (c) => openTerminal(c, '~', 24, 80)],
    ['list', (c) => listTerminals(c)],
    ['attach', (c) => attachTerminal(c, 't')],
    ['close', (c) => closeTerminal(c, 't')],
  ];

  it.each(cases)('%s sends nothing and is refused', async (_name, call) => {
    const relay = await connected({ terminalSessions: false });
    await expect(call(relay.client)).rejects.toBeInstanceOf(RelayRequestError);
    await expect(call(relay.client)).rejects.toMatchObject({ kind: 'unsupported' });
    expect(relay.wire()).toEqual([]);
  });

  it('input and resize throw', async () => {
    const relay = await connected({ terminalSessions: false });
    expect(() => sendTerminalInput(relay.client, 't', 'eA==')).toThrow(RelayRequestError);
    expect(() => resizeTerminal(relay.client, 't', 1, 1)).toThrow(RelayRequestError);
    expect(relay.wire()).toEqual([]);
  });
});
