import { screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { MemoryStorage } from '../../machines/store';
import { TabStore } from '../../state/tabs';
import { applyAppearance, DEFAULT_APPEARANCE, type Appearance } from '../../theme/appearance';
import { colors } from '../../theme/colors';
import { forgetSceneFailures } from '../sceneFailures';
import { marksFleet, mountShell } from '../testShell';
import { pump } from '../../testing/relayHarness';

jest.mock('react-native-webview', () => {
  throw new Error('module absent');
});

afterEach(() => {
  applyAppearance(DEFAULT_APPEARANCE);
  forgetSceneFailures();
});

const HIDDEN = { includeHiddenElements: true };

async function shell(a: Partial<Appearance>) {
  applyAppearance({ ...DEFAULT_APPEARANCE, ...a });
  const f = await marksFleet();
  const tabs = await TabStore.load(new MemoryStorage());
  await mountShell(f.fleet, tabs);
  await pump();
  return f;
}

it('a theme without a backdrop draws the shell', async () => {
  const f = await shell({});
  expect(screen.getByTestId('shell')).toBeTruthy();
  f.stop();
});

it('an animated theme draws the shell on its plain background, without the scene', async () => {
  const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    const f = await shell({ theme: 'Koi Pond' });
    expect(screen.getByTestId('shell')).toBeTruthy();
    expect(screen.getByLabelText('New tab')).toBeTruthy();
    expect(screen.queryByTestId('scene-backdrop', HIDDEN)).toBeNull();
    expect((StyleSheet.flatten(screen.getByTestId('shell').props.style) as { backgroundColor?: string }).backgroundColor).toBe(colors.bg);
    f.stop();
  } finally {
    spy.mockRestore();
  }
});
