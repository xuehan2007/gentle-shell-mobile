import { act, fireEvent, getDefaultNormalizer, render, screen, waitFor } from '@testing-library/react-native';
import { Keyboard, Linking, StyleSheet } from 'react-native';

import { bytesToBase64, utf8Encode } from '../../relay/bytes';
import { FleetProvider } from '../../state/FleetContext';
import { FakeClock } from '../../testing/fakeClock';
import { pump } from '../../testing/relayHarness';
import { toolsFleet } from '../../testing/toolsHost';
import { lastWebView, pageMessage } from '../../testing/webviewMock';
import { PageChannel } from '../pageChannel';
import { RESIZE_DEBOUNCE_MS } from '../resize';
import { PAGE_INPUT_LIMIT, PAGE_LINK_LIMIT, TerminalScreen, type FloatingTerminalProps } from '../ui/TerminalScreen';
import { TerminalsScreen } from '../ui/TerminalsScreen';

jest.mock('react-native-webview', () => jest.requireActual('../../testing/webviewMock'));

let stop: (() => void) | null = null;
afterEach(async () => {
  await act(async () => stop?.());
  stop = null;
});

describe('TerminalScreen', () => {
  it('opens a shell at the page’s size, shows its output in the page, and sends keys', async () => {
    const env = await toolsFleet();
    stop = env.stop;
    await render(
      <FleetProvider fleet={env.fleet}>
        <TerminalScreen machineId={env.machineId} cwd="/home/me/shop" />
      </FleetProvider>,
    );
    await pump();
    expect(env.sent('terminal_open')).toEqual([]); // waits for the page to measure itself
    const view = lastWebView();
    expect(view.props.source.html).toContain('xterm'); // the bundled page, no network
    expect(view.props.source.html).not.toMatch(/https?:\/\/(cdn|unpkg|jsdelivr)/);

    await act(async () => pageMessage({ type: 'ready', rows: 33, cols: 72 }));
    await pump();
    expect(env.sent('terminal_open')).toEqual([{ type: 'terminal_open', id: expect.any(String), cwd: '/home/me/shop', rows: 33, cols: 72 }]);
    expect(view.injected.join('')).toContain('me@box:~/shop$ ');

    await act(async () => pageMessage({ type: 'input', data: 'ls\r' }));
    expect(env.sent('terminal_input').at(-1)?.data).toBe('bHMN');

    await fireEvent.press(screen.getByLabelText('Esc'));
    expect(env.sent('terminal_input').at(-1)?.data).toBe('Gw==');
    await fireEvent.press(screen.getByLabelText('Up arrow'));
    expect(env.sent('terminal_input').at(-1)?.data).toBe('G1tB');

    await fireEvent.press(screen.getByLabelText('Ctrl'));
    expect(screen.getByLabelText('Ctrl').props.accessibilityState).toMatchObject({ selected: true });
    await act(async () => pageMessage({ type: 'input', data: 'c' }));
    expect(env.sent('terminal_input').at(-1)?.data).toBe('Aw==');
    expect(screen.getByLabelText('Ctrl').props.accessibilityState).toMatchObject({ selected: false });
  });

  it('says when the machine does not offer terminals', async () => {
    const env = await toolsFleet({ terminalSessions: false });
    stop = env.stop;
    await render(
      <FleetProvider fleet={env.fleet}>
        <TerminalScreen machineId={env.machineId} />
      </FleetProvider>,
    );
    await pump();
    expect(screen.getByText('Terminals aren’t available on this machine')).toBeTruthy();
  });
});

describe('TerminalScreen while its shell opens', () => {
  const openSlowly = async (floating?: FloatingTerminalProps) => {
    const env = await toolsFleet();
    stop = env.stop;
    const conn = env.transport.connections[0];
    const answer = conn.onSend!;
    let release = () => undefined as void;
    conn.onSend = (message) => {
      if (message.type === 'terminal_open') release = () => answer(message);
      else answer(message);
    };
    const view = await render(
      <FleetProvider fleet={env.fleet}>
        <TerminalScreen machineId={env.machineId} floating={floating} />
      </FleetProvider>,
    );
    await pump();
    await act(async () => pageMessage({ type: 'ready', rows: 24, cols: 80 }));
    await pump();
    expect(env.sent('terminal_open')).toHaveLength(1);
    const answered = async () => {
      await act(async () => release());
      await pump();
    };
    return { env, view, answered };
  };

  it('left meanwhile, it leaves no shell on the machine', async () => {
    const { env, view, answered } = await openSlowly();
    await view.unmount();
    await answered();
    expect(env.sent('terminal_close')).toEqual([{ type: 'terminal_close', id: expect.any(String), terminal: 't-1' }]);
    expect(env.host.tools.shell.list()).toEqual([]);
  });

  it('ended meanwhile from the floating card, the shell ends once it has opened and the card is told', async () => {
    const onEnded = jest.fn();
    const { env, answered } = await openSlowly({ slot: 'floating-1', title: 'Terminal in shop', onHide: jest.fn(), onTerminal: jest.fn(), onEnded });
    await fireEvent.press(screen.getByLabelText('End this terminal'));
    await fireEvent.press(screen.getByLabelText('End terminal'));
    await pump();
    expect(screen.queryByText('The shell was not ended.')).toBeNull();
    expect(onEnded).not.toHaveBeenCalled();
    await answered();
    expect(env.sent('terminal_close')).toHaveLength(1);
    expect(env.host.tools.shell.list()).toEqual([]);
    expect(onEnded).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('End this terminal?')).toBeNull();
  });
});

describe('TerminalScreen sandbox', () => {
  const openTerminal = async () => {
    const env = await toolsFleet();
    stop = env.stop;
    await render(
      <FleetProvider fleet={env.fleet}>
        <TerminalScreen machineId={env.machineId} />
      </FleetProvider>,
    );
    await pump();
    return env;
  };
  const ask = (url: string, isTopFrame = true): boolean =>
    lastWebView().props.onShouldStartLoadWithRequest({ url, navigationType: 'other', isTopFrame });

  let openURL: jest.SpyInstance;
  beforeEach(() => {
    openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  });
  afterEach(() => openURL.mockRestore());

  it('passes the hardening props and lets every navigation reach its handler', async () => {
    await openTerminal();
    expect(lastWebView().props).toMatchObject({
      originWhitelist: ['*'],
      javaScriptEnabled: true,
      domStorageEnabled: false,
      allowFileAccess: false,
      allowFileAccessFromFileURLs: false,
      allowUniversalAccessFromFileURLs: false,
      thirdPartyCookiesEnabled: false,
      sharedCookiesEnabled: false,
      useSharedProcessPool: false,
      geolocationEnabled: false,
      mediaPlaybackRequiresUserAction: true,
      mediaCapturePermissionGrantType: 'deny',
      allowsLinkPreview: false,
      setSupportMultipleWindows: false,
      javaScriptCanOpenWindowsAutomatically: false,
      cacheEnabled: false,
      mixedContentMode: 'never',
      incognito: true,
    });
  });

  it('allows the first load and refuses every navigation after it', async () => {
    await openTerminal();
    expect(ask('about:blank')).toBe(true);
    for (const url of ['about:blank', 'https://example.com/', 'intent://scan/#Intent;end', 'file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,x']) {
      expect(ask(url)).toBe(false);
      expect(ask(url, false)).toBe(false);
    }
    expect(openURL).not.toHaveBeenCalled();
  });

  it('remounts a page whose renderer died, with a fresh first load', async () => {
    await openTerminal();
    const first = lastWebView();
    expect(ask('about:blank')).toBe(true);
    await act(async () => first.props.onRenderProcessGone({ nativeEvent: { didCrash: false } }));
    expect(lastWebView()).not.toBe(first);
    expect(ask('about:blank')).toBe(true);
    expect(ask('about:blank')).toBe(false);
  });

  it('ignores a death from the page it already replaced and remounts once per death of the current page', async () => {
    await openTerminal();
    const first = lastWebView();
    await act(async () => first.props.onContentProcessDidTerminate({ nativeEvent: {} }));
    const second = lastWebView();
    expect(second).not.toBe(first);
    for (let i = 0; i < 5; i++) await act(async () => first.props.onContentProcessDidTerminate({ nativeEvent: {} }));
    expect(lastWebView()).toBe(second);
    expect(screen.queryByText('The terminal page stopped working. The shell keeps running there.')).toBeNull();
    await act(async () => second.props.onContentProcessDidTerminate({ nativeEvent: {} }));
    const third = lastWebView();
    expect(third).not.toBe(second);
    await act(async () => second.props.onRenderProcessGone({ nativeEvent: {} }));
    expect(lastWebView()).toBe(third);
  });

  it('stops feeding a page it gave up on, however much the shell writes', async () => {
    const env = await openTerminal();
    await act(async () => pageMessage({ type: 'ready', rows: 24, cols: 80 }));
    await pump();
    for (let i = 0; i < 4; i++) {
      const view = lastWebView();
      await act(async () => view.props.onRenderProcessGone({ nativeEvent: { didCrash: true } }));
    }
    expect(screen.getByText('The terminal page stopped working. The shell keeps running there.')).toBeTruthy();
    const write = jest.spyOn(PageChannel.prototype, 'write');
    const reset = jest.spyOn(PageChannel.prototype, 'reset');
    try {
      const chunk = bytesToBase64(utf8Encode('y\r\n'.repeat(4096)));
      await act(async () => {
        for (let i = 0; i < 50; i++) env.transport.connections[0].deliver({ type: 'terminal_output', terminal: 't-1', data: chunk });
      });
      expect(write).not.toHaveBeenCalled();
      expect(reset).not.toHaveBeenCalled();
    } finally {
      write.mockRestore();
      reset.mockRestore();
    }
  });

  it('asks before opening an http or https link from the terminal, showing its host above it, and opens it only after confirming', async () => {
    await openTerminal();
    const url = 'https://example.com/docs?q=1#top';
    await act(async () => pageMessage({ type: 'link', url }));
    expect(screen.getByText('Open this link?')).toBeTruthy();
    expect(screen.getByLabelText('Goes to example.com')).toBeTruthy();
    expect(screen.getByText('example.com')).toBeTruthy();
    expect(screen.getByText(url)).toBeTruthy();
    expect(openURL).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('Cancel'));
    expect(screen.queryByText('Open this link?')).toBeNull();
    expect(openURL).not.toHaveBeenCalled();

    await act(async () => pageMessage({ type: 'link', url: 'http://localhost:8080/' }));
    await fireEvent.press(screen.getByLabelText('Open link'));
    expect(openURL).toHaveBeenCalledTimes(1);
    expect(openURL).toHaveBeenCalledWith('http://localhost:8080/');
    expect(screen.queryByText('Open this link?')).toBeNull();
  });

  it.each([
    ['intent://scan/#Intent;scheme=zxing;end', 'intent://scan/#Intent;scheme=zxing;end', /only http and https/i],
    ['file:///data/data/app/secret', 'file:///data/data/app/secret', /only http and https/i],
    ['javascript:alert(1)', 'javascript:alert(1)', /only http and https/i],
    ['HTTPS:\n//evil', 'HTTPS:\\u{A}//evil', /plain ASCII/i],
    [' https://example.com/', ' https://example.com/', /plain ASCII/i],
    ['tel:123', 'tel:123', /only http and https/i],
    ['https://user:pass@example.com/', 'https://user:pass@example.com/', /user name or password/i],
    ['https://evil.com\\@good.com', 'https://evil.com\\@good.com', /backslash/i],
    ['https://\u0430pple.com/', 'https://\\u{430}pple.com/', /plain ASCII/i],
    ['https://example.com/\u202Egnp.exe', 'https://example.com/\\u{202E}gnp.exe', /plain ASCII/i],
    ['https://exa\u200Bmple.com/', 'https://exa\\u{200B}mple.com/', /plain ASCII/i],
    ['https://example.com/\u0085', 'https://example.com/\\u{85}', /plain ASCII/i],
    ['javascript:alert(1)\u2026 (9 characters)', 'javascript:alert(1)\\u{2026} (9 characters)', /plain ASCII/i],
  ])(
    'refuses to open %j and shows it as text, with the reason',
    async (url, shown, reason) => {
      await openTerminal();
      await act(async () => pageMessage({ type: 'link', url }));
      expect(screen.getByText('Link not opened')).toBeTruthy();
      expect(screen.getByText(reason)).toBeTruthy();
      expect(screen.getByText(shown, { normalizer: getDefaultNormalizer({ trim: false, collapseWhitespace: false }) })).toBeTruthy();
      expect(screen.queryByLabelText('Open link')).toBeNull();
      await fireEvent.press(screen.getByLabelText('OK'));
      expect(screen.queryByText('Link not opened')).toBeNull();
      expect(openURL).not.toHaveBeenCalled();
    },
  );

  it('shows a cut long link with the cut said apart from the link text', async () => {
    await openTerminal();
    await act(async () => pageMessage({ type: 'link', url: `https://example.com/${'a'.repeat(2100)}` }));
    expect(screen.getByText(/longer than 2048/i)).toBeTruthy();
    const text = screen.getByText(`https://example.com/${'a'.repeat(2028)}`);
    const cut = screen.getByText('Cut here: 72 more characters not shown (2120 in all).');
    expect(cut).not.toBe(text);
    expect(text.props.selectable).toBe(true);
    expect(cut.props.selectable).toBeFalsy();
  });

  it('does not replace the link under an open sheet', async () => {
    await openTerminal();
    await act(async () => pageMessage({ type: 'link', url: 'https://first.example/' }));
    await act(async () => pageMessage({ type: 'link', url: 'https://second.example/' }));
    await act(async () => pageMessage({ type: 'link', url: 'javascript:alert(1)' }));
    expect(screen.getByText('https://first.example/')).toBeTruthy();
    expect(screen.queryByText('https://second.example/')).toBeNull();
    expect(screen.queryByText('Link not opened')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Open link'));
    expect(openURL).toHaveBeenCalledTimes(1);
    expect(openURL).toHaveBeenCalledWith('https://first.example/');
    // Closed: the next link shows.
    await act(async () => pageMessage({ type: 'link', url: 'https://third.example/' }));
    expect(screen.getByText('https://third.example/')).toBeTruthy();
  });

  it('drops a link longer than PAGE_LINK_LIMIT before it reaches a sheet', async () => {
    expect(PAGE_LINK_LIMIT).toBe(4096);
    await openTerminal();
    await act(async () => pageMessage({ type: 'link', url: `https://example.com/${'a'.repeat(PAGE_LINK_LIMIT)}` }));
    expect(screen.queryByText('Open this link?')).toBeNull();
    expect(screen.queryByText('Link not opened')).toBeNull();
    const longest = `https://example.com/${'a'.repeat(PAGE_LINK_LIMIT - 'https://example.com/'.length)}`;
    await act(async () => pageMessage({ type: 'link', url: longest }));
    expect(screen.getByText('Link not opened')).toBeTruthy();
  });

  it('ignores a link message without a string url', async () => {
    await openTerminal();
    await act(async () => pageMessage({ type: 'link', url: 42 }));
    expect(screen.queryByText('Open this link?')).toBeNull();
    expect(screen.queryByText('Link not opened')).toBeNull();
  });
});

describe('TerminalScreen and the soft keyboard', () => {
  const openReady = async () => {
    const env = await toolsFleet();
    stop = env.stop;
    await render(
      <FleetProvider fleet={env.fleet}>
        <TerminalScreen machineId={env.machineId} />
      </FleetProvider>,
    );
    await pump();
    await act(async () => pageMessage({ type: 'ready', rows: 24, cols: 80 }));
    await pump();
    return env;
  };
  const pageCalls = () => lastWebView().injected.filter((code) => /"type":"(blur|focus)"/.test(code)).map((code) => /"type":"(\w+)"/.exec(code)![1]);

  let dismiss: jest.SpyInstance;
  let visible: jest.SpyInstance;
  let openURL: jest.SpyInstance;
  let seen: { sheet: boolean; calls: string[] }[];
  beforeEach(() => {
    seen = [];
    dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {
      seen.push({ sheet: screen.queryByText(/Open this link\?|End this terminal\?/) !== null, calls: pageCalls() });
    });
    visible = jest.spyOn(Keyboard, 'isVisible').mockReturnValue(true);
    openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  });
  afterEach(() => {
    dismiss.mockRestore();
    visible.mockRestore();
    openURL.mockRestore();
  });

  it('dismisses the keyboard and blurs the page before the link sheet shows, and gives the terminal focus back when it closes', async () => {
    await openReady();
    await act(async () => pageMessage({ type: 'link', url: 'https://example.com/' }));
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([{ sheet: false, calls: [] }]);
    expect(pageCalls()).toEqual(['blur']);
    expect(screen.getByText('Open this link?')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Cancel'));
    expect(screen.queryByText('Open this link?')).toBeNull();
    expect(pageCalls()).toEqual(['blur', 'focus']);
  });

  it('does the same for a refused link, and a later link under the open sheet changes nothing', async () => {
    await openReady();
    await act(async () => pageMessage({ type: 'link', url: 'javascript:alert(1)' }));
    await act(async () => pageMessage({ type: 'link', url: 'https://example.com/' }));
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(pageCalls()).toEqual(['blur']);
    await fireEvent.press(screen.getByLabelText('OK'));
    expect(pageCalls()).toEqual(['blur', 'focus']);
  });

  it('leaves the focus alone when the keyboard was down', async () => {
    visible.mockReturnValue(false);
    await openReady();
    await act(async () => pageMessage({ type: 'link', url: 'https://example.com/' }));
    expect(screen.getByText('Open this link?')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Cancel'));
    expect(pageCalls().filter((call) => call === 'focus')).toEqual([]);
  });

  it('dismisses the keyboard before the End this terminal confirmation, and gives the focus back on Cancel', async () => {
    await openReady();
    await fireEvent.press(screen.getByLabelText('End this terminal'));
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([{ sheet: false, calls: [] }]);
    expect(pageCalls()).toEqual(['blur']);
    expect(screen.getByText('End this terminal?')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Cancel'));
    expect(screen.queryByText('End this terminal?')).toBeNull();
    expect(pageCalls()).toEqual(['blur', 'focus']);
  });
});

describe('TerminalScreen page messages', () => {
  const raw = (data: string) => lastWebView().props.onMessage({ nativeEvent: { data } });
  const openPage = async (clock?: FakeClock) => {
    const env = await toolsFleet();
    stop = env.stop;
    await render(
      <FleetProvider fleet={env.fleet}>
        <TerminalScreen machineId={env.machineId} clock={clock} />
      </FleetProvider>,
    );
    await pump();
    return env;
  };

  it('drops a ready or size message whose grid is not whole rows and columns from 1 to 1000', async () => {
    const clock = new FakeClock();
    const settle = () => act(async () => clock.advance(RESIZE_DEBOUNCE_MS));
    const env = await openPage(clock);
    const bad = [
      { rows: '24', cols: 80 },
      { rows: 24 },
      { rows: 0, cols: 80 },
      { rows: 24, cols: 1001 },
      { rows: 24.5, cols: 80 },
      { rows: -1, cols: 80 },
      { rows: null, cols: 80 },
      { rows: 1e9, cols: 1e9 },
    ];
    for (const grid of bad) await act(async () => pageMessage({ type: 'ready', ...grid }));
    await pump();
    expect(env.sent('terminal_open')).toEqual([]);
    expect(lastWebView().injected).toEqual([]); // the page was not treated as ready

    await act(async () => pageMessage({ type: 'ready', rows: 1000, cols: 1 }));
    await pump();
    expect(env.sent('terminal_open')).toEqual([{ type: 'terminal_open', id: expect.any(String), cwd: '~', rows: 1000, cols: 1 }]);

    for (const grid of bad) await act(async () => pageMessage({ type: 'size', ...grid }));
    await settle();
    expect(env.sent('terminal_resize')).toEqual([]);
    await act(async () => pageMessage({ type: 'size', rows: 30, cols: 100 }));
    await settle();
    expect(env.sent('terminal_resize')).toEqual([expect.objectContaining({ type: 'terminal_resize', terminal: 't-1', rows: 30, cols: 100 })]);
  });

  it('without a clock, sends a settled size on the real timers', async () => {
    const env = await openPage();
    await act(async () => pageMessage({ type: 'ready', rows: 24, cols: 80 }));
    await pump();
    await act(async () => pageMessage({ type: 'size', rows: 30, cols: 100 }));
    await waitFor(() => expect(env.sent('terminal_resize')).toEqual([expect.objectContaining({ type: 'terminal_resize', rows: 30, cols: 100 })]));
  });

  it('drops input that is not a string or is longer than PAGE_INPUT_LIMIT, and sends nothing for it', async () => {
    const env = await openPage();
    await act(async () => pageMessage({ type: 'ready', rows: 24, cols: 80 }));
    await pump();
    await fireEvent.press(screen.getByLabelText('Ctrl')); // a dropped message must not use the latch either
    for (const data of [42, null, ['ls'], { toString: 'x' }, undefined, true, 'x'.repeat(PAGE_INPUT_LIMIT + 1)]) {
      await act(async () => pageMessage({ type: 'input', data }));
    }
    expect(env.sent('terminal_input')).toEqual([]);
    expect(screen.getByLabelText('Ctrl').props.accessibilityState).toMatchObject({ selected: true });
    await act(async () => pageMessage({ type: 'input', data: 'c' }));
    expect(env.sent('terminal_input').map((m) => m.data)).toEqual(['Aw==']);
    await act(async () => pageMessage({ type: 'input', data: 'x'.repeat(PAGE_INPUT_LIMIT) }));
    expect(env.sent('terminal_input')).toHaveLength(2);
  });

  it('ignores unknown, malformed and non-object messages, and modes that are not a boolean', async () => {
    const env = await openPage();
    await act(async () => pageMessage({ type: 'ready', rows: 24, cols: 80 }));
    await pump();
    for (const data of ['not json', 'null', '42', '"input"', '[]', '{}', '{"type":7}', '{"type":"exec","data":"rm -rf /"}', '{"type":"__proto__"}']) {
      await act(async () => raw(data));
    }
    await act(async () => pageMessage({ type: 'modes', applicationCursor: 'yes' }));
    await act(async () => pageMessage({ type: 'modes' }));
    expect(env.sent('terminal_input')).toEqual([]);
    await fireEvent.press(screen.getByLabelText('Up arrow'));
    expect(env.sent('terminal_input').map((m) => m.data)).toEqual(['G1tB']); // still normal cursor keys
    await act(async () => pageMessage({ type: 'modes', applicationCursor: true }));
    await fireEvent.press(screen.getByLabelText('Up arrow'));
    expect(env.sent('terminal_input').at(-1)?.data).toBe('G09B');
  });
});

describe('the strip of the full-screen terminal', () => {
  const show = async (props: { cwd?: string; terminal?: string }, prepare?: (env: Awaited<ReturnType<typeof toolsFleet>>) => void) => {
    const env = await toolsFleet();
    stop = env.stop;
    prepare?.(env);
    await render(
      <FleetProvider fleet={env.fleet}>
        <TerminalScreen machineId={env.machineId} {...props} />
      </FleetProvider>,
    );
    await pump();
    return env;
  };
  const ready = async () => {
    await act(async () => pageMessage({ type: 'ready', rows: 24, cols: 80 }));
    await pump();
  };

  it('names the folder and the machine once attached, the status before and after', async () => {
    await show({ cwd: '/home/me/shop' });
    expect(screen.getByText('Starting…')).toBeTruthy();
    expect(screen.queryByLabelText('shop · Workstation')).toBeNull();
    await ready();
    expect(screen.getByLabelText('shop · Workstation')).toBeTruthy();
    const folder = StyleSheet.flatten(screen.getByText('shop').props.style);
    const machine = StyleSheet.flatten(screen.getByText(' · Workstation').props.style);
    expect(folder.flexShrink).toBe(1);
    expect(machine).toMatchObject({ flexShrink: 0, maxWidth: '50%' });
    await act(async () => pageMessage({ type: 'input', data: 'exit\r' }));
    await pump();
    expect(screen.getByText('The shell ended.')).toBeTruthy();
    expect(screen.queryByLabelText('shop · Workstation')).toBeNull();
  });

  it('names the home folder ~, given as such, not given, or by its path', async () => {
    for (const cwd of ['~', undefined, '/home/me']) {
      await show({ cwd });
      await ready();
      expect(screen.getByLabelText('~ · Workstation')).toBeTruthy();
      await screen.unmount();
      await act(async () => stop?.());
    }
  });

  it('with a listed shell and its folder, attaches to it and never opens one', async () => {
    const env = await show({ terminal: 't-1', cwd: '/home/me/docs' }, (e) => void e.host.tools.shell.spawn('/home/me/docs'));
    await ready();
    expect(screen.getByLabelText('docs · Workstation')).toBeTruthy();
    expect(env.sent('terminal_attach').map((m) => m.terminal)).toEqual(['t-1']);
    expect(env.sent('terminal_open')).toEqual([]);
  });
});

describe('TerminalsScreen', () => {
  it('names the folder a new terminal opens in, and opens it there', async () => {
    const env = await toolsFleet();
    stop = env.stop;
    const onOpen = jest.fn();
    await render(
      <FleetProvider fleet={env.fleet}>
        <TerminalsScreen machineId={env.machineId} cwd="/home/me/shop" onOpen={onOpen} />
      </FleetProvider>,
    );
    await pump();
    await fireEvent.press(screen.getByRole('button', { name: 'New terminal in shop' }));
    expect(onOpen.mock.calls).toEqual([[undefined, '/home/me/shop']]);
  });

  it('lists running shells, opens one, starts a new one, and ends one after confirming', async () => {
    const env = await toolsFleet();
    stop = env.stop;
    env.host.tools.shell.spawn('/home/me/docs');
    const opened: [string | undefined, string?][] = [];
    await render(
      <FleetProvider fleet={env.fleet}>
        <TerminalsScreen machineId={env.machineId} onOpen={(terminal, cwd) => opened.push([terminal, cwd])} />
      </FleetProvider>,
    );
    await pump();
    expect(env.sent('terminal_list')).toHaveLength(1);
    await fireEvent.press(screen.getByLabelText('Terminal in /home/me/docs'));
    expect(opened).toEqual([['t-1', '/home/me/docs']]);
    await fireEvent.press(screen.getByLabelText('New terminal in ~'));
    expect(opened[1]).toEqual([undefined, '~']);

    await fireEvent.press(screen.getByLabelText('End terminal in /home/me/docs'));
    expect(env.sent('terminal_close')).toEqual([]);
    expect(screen.getByText('End this terminal?')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('End terminal'));
    await pump();
    expect(env.sent('terminal_close')).toEqual([{ type: 'terminal_close', id: expect.any(String), terminal: 't-1' }]);
    expect(screen.getByText('No terminals running on Workstation.')).toBeTruthy();
  });
});
