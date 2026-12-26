import { act, renderHook } from '@testing-library/react-native';

import { appSceneFailures, createSceneFailures, forgetSceneFailures, useSceneFailures } from '../sceneFailures';

describe('scene failures', () => {
  it('keeps a failed scene off, tells its listeners once, and forgets on a new session', () => {
    const scenes = createSceneFailures();
    let heard = 0;
    const stop = scenes.subscribe(() => heard++);
    scenes.add('rain');
    scenes.add('rain');
    expect(scenes.has('rain')).toBe(true);
    expect(scenes.has('snow')).toBe(false);
    expect(heard).toBe(1);
    const version = scenes.version();
    scenes.clear();
    expect(scenes.has('rain')).toBe(false);
    stop();
    scenes.add('snow');
    expect(heard).toBe(1);
    expect(scenes.version()).not.toBe(version);
  });

  it('the hook renders again when a scene fails, from either store user', async () => {
    const scenes = createSceneFailures();
    let renders = 0;
    const { result } = await renderHook(() => {
      renders++;
      return useSceneFailures(scenes);
    });
    expect(result.current.failed('rain')).toBe(false);
    const before = renders;
    await act(async () => result.current.fail('rain'));
    expect(renders).toBeGreaterThan(before);
    expect(result.current.failed('rain')).toBe(true);
  });

  it('the app’s store lasts the app session, shared by every shell, and forgetSceneFailures starts a new one', async () => {
    const { result } = await renderHook(() => useSceneFailures());
    await act(async () => result.current.fail('aurora'));
    expect(appSceneFailures().has('aurora')).toBe(true);
    const other = await renderHook(() => useSceneFailures());
    expect(other.result.current.failed('aurora')).toBe(true);
    forgetSceneFailures();
    expect(appSceneFailures().has('aurora')).toBe(false);
  });
});
