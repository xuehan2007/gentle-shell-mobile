import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';

import { MemoryStorage } from '../../machines/store';
import { TabStore } from '../../state/tabs';
import { lastWebView, pageMessage } from '../../testing/webviewMock';
import { applyAppearance, DEFAULT_APPEARANCE, setStyle, type Appearance } from '../../theme/appearance';
import { colors } from '../../theme/colors';
import { navigationTheme, stackOptions } from '../../navigation/RootNavigator';
import { RENDERER_RESTARTS } from '../../ui/SandboxedHtml';
import { Drawer } from '../Drawer';
import { forgetSceneFailures } from '../sceneFailures';
import { marksFleet, mountShell } from '../testShell';
import { pump } from '../../testing/relayHarness';

jest.mock('react-native-webview', () => jest.requireActual('../../testing/webviewMock'));

const HIDDEN = { includeHiddenElements: true };

afterEach(() => {
  applyAppearance(DEFAULT_APPEARANCE);
  forgetSceneFailures();
});

const flat = (node: { props: { style?: unknown } }) => (StyleSheet.flatten(node.props.style as object) ?? {}) as Record<string, unknown>;
const opaque = (color: unknown) => typeof color === 'string' && /^#[0-9A-F]{6}$/i.test(color);

function lastSet() {
  const calls = lastWebView().injected.filter((c) => c.startsWith('window.__gn'));
  const last = calls[calls.length - 1];
  return last ? JSON.parse(/window\.__gn\((.*)\);true;$/.exec(last)![1]) : null;
}

async function shell(appearance: Partial<Appearance>, tab?: string) {
  applyAppearance({ ...DEFAULT_APPEARANCE, ...appearance });
  const f = await marksFleet();
  const tabs = await TabStore.load(new MemoryStorage());
  if (tab) tabs.open({ machineId: f.machineId, sessionId: tab, title: tab });
  await mountShell(f.fleet, tabs);
  await pump();
  return f;
}

describe('the theme’s backdrop in the shell', () => {
  it('runs an animated theme’s scene behind the views, over the theme’s ground, with its sky and veil', async () => {
    const f = await shell({ theme: 'Koi Pond' });
    const layer = screen.getByTestId('scene-backdrop', HIDDEN);
    expect(layer).toBeTruthy();
    const root = screen.getByTestId('shell');
    expect(root.props.style).toEqual(expect.arrayContaining([expect.objectContaining({ backgroundColor: colors.bg })]));
    const html = lastWebView().props.source.html as string;
    expect(JSON.parse(/id="gn-scene">([\s\S]*?)<\/script>/.exec(html)![1])).toMatchObject({ name: 'koi-pond', speed: 1, cell: 22 });
    expect(html).toContain('<div id="gn-sky"></div>');
    expect(html).toContain('<div id="gn-veil"></div>');
    f.stop();
  });

  it('sizes the scene’s cell by the Appearance scene scale (Middle by default), and a change makes the page again at once', async () => {
    const f = await shell({ theme: 'Koi Pond' });
    const settings = () => JSON.parse(/id="gn-scene">([\s\S]*?)<\/script>/.exec(lastWebView().props.source.html as string)![1]);
    expect(settings()).toMatchObject({ name: 'koi-pond', cellScale: 'middle' });
    await act(async () => setStyle(new MemoryStorage(), { sceneScale: 'fixed22' }));
    expect(settings()).toMatchObject({ name: 'koi-pond', cellScale: 'fixed22' });
    expect(screen.getByTestId('scene-backdrop', HIDDEN)).toBeTruthy();
    f.stop();
  });

  it('runs nothing for a theme without a backdrop, or with its decorations hidden at start', async () => {
    const plain = await shell({});
    expect(screen.queryByTestId('scene-backdrop', HIDDEN)).toBeNull();
    plain.stop();
    const hidden = await shell({ theme: 'Koi Pond', decorations: 'hidden' });
    expect(screen.queryByTestId('scene-backdrop', HIDDEN)).toBeNull();
    hidden.stop();
  });

  it('counts every touch in the shell as input for the two-minute rest (SceneBackdrop.test.tsx runs the clock)', async () => {
    const f = await shell({ theme: 'Koi Pond' });
    const root = screen.getByTestId('shell');
    expect(typeof root.props.onTouchStart).toBe('function');
    await act(async () => fireEvent(root, 'touchStart'));
    expect(screen.getByTestId('scene-backdrop', HIDDEN)).toBeTruthy();
    f.stop();
  });

  it('holds still while the shown agent works when animate while you work is off', async () => {
    const f = await shell({ theme: 'Koi Pond', animateWhileWorking: false }, 'w1');
    await act(async () => pageMessage({ type: 'ready', scene: 'koi-pond' }));
    expect(lastSet()).toEqual({ type: 'set', motion: 'smooth', moving: false });
    f.stop();
  });
});

describe('the shell’s root under the glass', () => {
  it('is the theme’s own background only while the panels are glass; else the panel', async () => {
    const glass = await shell({ theme: 'Koi Pond' });
    expect(flat(screen.getByTestId('shell')).backgroundColor).toBe(colors.bg);
    glass.stop();
    const hidden = await shell({ theme: 'Koi Pond', decorations: 'hidden' });
    expect(flat(screen.getByTestId('shell')).backgroundColor).toBe(colors.panel);
    expect(colors.panel).not.toBe(colors.bg);
    hidden.stop();
    const plain = await shell({ theme: 'Studio' });
    expect(flat(screen.getByTestId('shell')).backgroundColor).toBe(colors.panel);
    plain.stop();
  });
});

describe('a scene that fails', () => {
  it('a page error unmounts the scene; the theme’s plain background stays for the rest of the session', async () => {
    const f = await shell({ theme: 'Koi Pond' });
    await act(async () => pageMessage({ type: 'error', message: 'draw failed' }));
    await pump();
    expect(screen.queryByTestId('scene-backdrop', HIDDEN)).toBeNull();
    expect(flat(screen.getByTestId('shell')).backgroundColor).toBe(colors.bg);
    f.stop();
    // The shell made again in the same session doesn't start it again.
    const again = await shell({ theme: 'Koi Pond' });
    expect(screen.queryByTestId('scene-backdrop', HIDDEN)).toBeNull();
    expect(flat(screen.getByTestId('shell')).backgroundColor).toBe(colors.bg);
    again.stop();
  });

  it('renderer restarts given up unmount the scene too', async () => {
    const f = await shell({ theme: 'Koi Pond' });
    for (let i = 0; i <= RENDERER_RESTARTS && screen.queryByTestId('scene-backdrop', HIDDEN); i++) {
      await act(async () => lastWebView().props.onRenderProcessGone({ nativeEvent: {} }));
      await pump();
    }
    expect(screen.queryByTestId('scene-backdrop', HIDDEN)).toBeNull();
    expect(screen.getByTestId('shell')).toBeTruthy();
    f.stop();
  });

  it('no first frame in time unmounts the scene', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick', 'setImmediate'] });
    try {
      const f = await shell({ theme: 'Koi Pond' });
      expect(screen.getByTestId('scene-backdrop', HIDDEN)).toBeTruthy();
      await act(async () => void jest.advanceTimersByTime(15_000));
      await pump();
      expect(screen.queryByTestId('scene-backdrop', HIDDEN)).toBeNull();
      f.stop();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('over the conversation, solid', () => {
  it('the left and right drawers are opaque under the glass, as the desktop’s sidebars sit beside content', async () => {
    applyAppearance({ ...DEFAULT_APPEARANCE, theme: 'Koi Pond' });
    expect(colors.panel.startsWith('rgba(')).toBe(true);
    for (const side of ['left', 'right'] as const) {
      const view = await render(
        <Drawer side={side} open onOpen={() => undefined} onClose={() => undefined} label="Panel" top={0}>
          <Text>inside</Text>
        </Drawer>,
      );
      let node = screen.getByLabelText('Panel');
      while (node.parent && flat(node).position !== 'absolute') node = node.parent;
      expect(flat(node).backgroundColor).toBe(colors.ground);
      expect(opaque(flat(node).backgroundColor)).toBe(true);
      view.unmount();
    }
  });

  it('pushed screens: the navigator’s content and header are opaque under the glass', () => {
    applyAppearance({ ...DEFAULT_APPEARANCE, theme: 'Koi Pond' });
    expect(colors.window.startsWith('rgba(')).toBe(true);
    const theme = navigationTheme();
    expect(theme.colors.background).toBe(colors.ground);
    expect(opaque(theme.colors.card)).toBe(true);
    const options = stackOptions();
    expect(options.contentStyle).toEqual({ backgroundColor: colors.ground });
    expect(opaque(options.headerStyle.backgroundColor)).toBe(true);
    expect(options.headerTintColor).toBe(colors.fg);
  });
});
