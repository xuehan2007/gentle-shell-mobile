import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, Linking } from 'react-native';

import type { NativeKeyEvent } from '../../../../modules/gentle-keys';
import { resetLanguageForTest, setLanguageForTest } from '../../../i18n/store';
import { MemoryStorage } from '../../../machines/store';
import { OpenVoiceModelsContext } from '../../../shell/VoiceModelsContext';
import { fakeTimeHere } from '../../../testing/fakeTimeHere';
import { setAppLocalVoice } from '../../../voice/local/app';
import { deferred } from '../../../voice/local/testing/fakes';
import { fakeVoice, type FakeVoice } from '../../../voice/local/testing/voice';
import { setAppVoiceSettings, VoiceSettings } from '../../../voice/settings';
import { requestDictationToggle } from '../../../voice/shortcut';
import { Composer, type ComposerProps } from '../Composer';

jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));
jest.mock('expo-file-system', () => ({ File: class {} }));
jest.mock('expo-image-manipulator', () => ({ SaveFormat: {}, ImageManipulator: {} }));

const mockKeys = {
  listeners: new Set<(e: NativeKeyEvent) => void>(),
  palette: [] as boolean[],
  addListener(_: 'onKey', listener: (e: NativeKeyEvent) => void) {
    this.listeners.add(listener);
    return { remove: () => void this.listeners.delete(listener) };
  },
  async setPaletteKeys(on: boolean) {
    this.palette.push(on);
  },
};
jest.mock('../../../../modules/gentle-keys', () => ({ loadKeysModule: () => mockKeys }));

const BASE = 'whisper-base';
const MIC = 'Voice dictation';
const STOP = 'Stop and transcribe';
const props: ComposerProps = { disabled: false, working: false, waits: false, onSend: async () => undefined, onStop: async () => undefined };
const input = () => screen.getByLabelText('Message to the agent');
const press = (label: string) =>
  act(async () => {
    fireEvent.press(screen.getByLabelText(label));
  });
const shortcut = () =>
  act(async () => {
    requestDictationToggle();
  });

fakeTimeHere();

let fake: FakeVoice;
let settings: VoiceSettings;
let appStates: ((state: string) => void)[];
let spy: jest.SpyInstance;
const openModels = jest.fn();
const appGoes = (state: string) => act(async () => appStates.forEach((fn) => fn(state)));

beforeEach(() => {
  openModels.mockClear();
  settings = new VoiceSettings(new MemoryStorage());
  setAppVoiceSettings(settings);
  appStates = [];
  spy = jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, fn: (state: string) => void) => {
    appStates.push(fn);
    return { remove: () => undefined };
  }) as unknown as typeof AppState.addEventListener);
});
afterEach(() => {
  spy.mockRestore();
  setAppLocalVoice(undefined);
  setAppVoiceSettings(null);
  resetLanguageForTest();
});

const composer = (given: Partial<ComposerProps> = {}) => (
  <OpenVoiceModelsContext.Provider value={openModels}>
    <Composer {...props} {...given} />
  </OpenVoiceModelsContext.Provider>
);

async function ready(selected: string | null = BASE) {
  fake = fakeVoice({ installed: [BASE] });
  if (selected) await fake.voice.store.select(selected);
  setAppLocalVoice(fake.voice);
}

async function mount(given?: Partial<ComposerProps>) {
  await ready();
  return render(composer(given));
}

describe('the mic button', () => {
  it('shows when this build runs local models, even with none downloaded, and asks nothing before it is tapped', async () => {
    fake = fakeVoice();
    setAppLocalVoice(fake.voice);
    await render(composer());
    expect(screen.getByLabelText(MIC)).toBeTruthy();
    expect(fake.recorder.asked).toBe(0);
    expect(openModels).not.toHaveBeenCalled();
  });

  it('is not there in a build without the native modules, nor does the shortcut hear it', async () => {
    setAppLocalVoice(null);
    await render(composer());
    expect(screen.queryByLabelText(MIC)).toBeNull();
    expect(requestDictationToggle()).toBe(false);
  });
});

describe('with no usable model', () => {
  const nothingRecorded = () => {
    expect(fake.recorder.asked).toBe(0);
    expect(fake.recorder.log).toEqual([]);
    expect(input().props.value).toBe('Hi');
    expect(screen.getByLabelText(MIC).props.accessibilityState).toMatchObject({ busy: false });
    expect(screen.queryByRole('alert')).toBeNull();
  };

  it.each([
    ['the mic', () => press(MIC)],
    ['the shortcut', shortcut],
  ])('%s opens the Voice models page without asking for the microphone, and keeps the draft', async (_what, tap) => {
    await ready(null);
    await render(composer({ initialText: 'Hi' }));
    await tap();
    expect(openModels).toHaveBeenCalledTimes(1);
    nothingRecorded();
  });

  it('opens it when the selected model’s file is gone', async () => {
    await ready();
    await render(composer({ initialText: 'Hi' }));
    fake.files.disk.clear();
    await press(MIC);
    expect(openModels).toHaveBeenCalledTimes(1);
    nothingRecorded();
  });

  it.each([
    ['records when a model turns out to be selected', BASE, 0],
    ['opens the page when none is', null, 1],
  ])('loads the stored choice first, then %s', async (_what, selected, opened) => {
    await ready(selected);
    const gate = deferred<void>();
    const { storage } = fake;
    const read = storage.getItem.bind(storage);
    storage.getItem = async (key) => {
      await gate.promise;
      return read(key);
    };
    fake = fakeVoice({ installed: [BASE], storage });
    setAppLocalVoice(fake.voice);
    await render(composer());
    await press(MIC);
    expect(openModels).not.toHaveBeenCalled();
    expect(fake.recorder.asked).toBe(0);
    await act(async () => gate.resolve());
    expect(openModels).toHaveBeenCalledTimes(opened);
    expect(fake.recorder.capturing).toBe(!opened);
  });
});

describe('while dictating', () => {
  it('a hardware Esc cancels, which the keys module catches only then', async () => {
    await mount({ initialText: 'Hi' });
    expect(mockKeys.palette.at(-1) ?? false).toBe(false);
    await press(MIC);
    expect(mockKeys.palette.at(-1)).toBe(true);
    await act(async () => {
      for (const l of [...mockKeys.listeners]) l({ key: 'Escape', code: 'Escape', meta: false, ctrl: false, alt: false, shift: false, repeat: false });
    });
    expect(fake.recorder.log).toEqual(['start', 'abort']);
    expect(input().props.value).toBe('Hi');
    expect(mockKeys.palette.at(-1)).toBe(false);
  });

  it('stops when the composer goes away', async () => {
    const view = await mount();
    await press(MIC);
    await act(async () => view.unmount());
    expect(fake.recorder.log).toEqual(['start', 'abort']);
  });

  it('stops when the app goes to the background, not when it is only inactive', async () => {
    await mount();
    await press(MIC);
    await appGoes('inactive');
    expect(fake.recorder.capturing).toBe(true);
    await appGoes('background');
    expect(fake.recorder.log).toEqual(['start', 'stop']);
    await appGoes('active');
    expect(fake.recorder.capturing).toBe(false);
    expect(screen.getByLabelText(MIC)).toBeTruthy();
  });
});

describe('the language', () => {
  const heardIn = async () => {
    await press(screen.queryByLabelText(MIC) ? MIC : 'Dictado por voz');
    await press(screen.queryByLabelText(STOP) ? STOP : 'Detener y transcribir');
    return fake.speech.jobs[0]!.options;
  };

  it('follows the app by default', async () => {
    setLanguageForTest('es');
    await mount();
    expect(await heardIn()).toMatchObject({ language: 'es' });
  });

  it('is the one chosen in Settings › General › Voice', async () => {
    await settings.setLanguage('es');
    await mount();
    expect(await heardIn()).toMatchObject({ language: 'es' });
  });
});

describe('the microphone permission', () => {
  it('denied: nothing records, the composer says so and opens the phone’s settings', async () => {
    const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    await mount({ initialText: 'Hi' });
    fake.recorder.answer = async () => false;
    await press(MIC);
    expect(fake.recorder.log).toEqual([]);
    expect(screen.getByText('Gentle Shell can’t use the microphone. Allow it in the phone’s settings to dictate.')).toBeTruthy();
    await press('Open settings');
    expect(openSettings).toHaveBeenCalledTimes(1);
    expect(input().props.value).toBe('Hi');
    openSettings.mockRestore();
  });

  async function asking() {
    await mount();
    const answer = deferred<boolean>();
    fake.recorder.answer = () => answer.promise;
    await press(MIC);
    await appGoes('background');
    return answer;
  }

  it('its dialog pauses the app (Android): granting records from that same tap', async () => {
    const answer = await asking();
    await appGoes('active');
    await act(async () => answer.resolve(true));
    expect(fake.recorder.log).toEqual(['start']);
    expect(screen.getByLabelText(STOP)).toBeTruthy();
    await appGoes('background');
    expect(fake.recorder.log).toEqual(['start', 'stop']);
  });

  it('granted while the app stays in the background: does not record, then or later', async () => {
    const answer = await asking();
    await act(async () => answer.resolve(true));
    await act(async () => void (await jest.advanceTimersByTimeAsync(5_000)));
    expect(screen.getByLabelText(MIC).props.accessibilityState).toMatchObject({ busy: false });
    await appGoes('active');
    expect(fake.recorder.log).toEqual([]);
  });

  it('waits for a person who reads the dialog', async () => {
    const answer = await asking();
    await act(async () => void (await jest.advanceTimersByTimeAsync(60_000)));
    expect(screen.queryByRole('alert')).toBeNull();
    await appGoes('active');
    await act(async () => answer.resolve(true));
    expect(fake.recorder.log).toEqual(['start']);
  });
});

describe('the dictation shortcut', () => {
  it('starts and stops dictation in the shown composer, like its mic, and never sends', async () => {
    const onSend = jest.fn(async () => undefined);
    await mount({ onSend, initialText: 'Hi' });
    await shortcut();
    expect(screen.getByLabelText(STOP)).toBeTruthy();
    await shortcut();
    await act(async () => fake.speech.answer('there'));
    expect(input().props.value).toBe('Hi there');
    expect(onSend).not.toHaveBeenCalled();
  });

  it('only the shown composer reacts: a hidden one does not', async () => {
    await ready();
    await render(
      <>
        {composer({ shown: false, initialText: 'hidden' })}
        {composer({ initialText: 'shown' })}
      </>,
    );
    const [hidden, shown] = screen.getAllByLabelText('Message to the agent');
    await shortcut();
    await shortcut();
    await act(async () => fake.speech.answer('one'));
    expect(shown!.props.value).toBe('shown one');
    expect(hidden!.props.value).toBe('hidden');
  });

  it('a hidden composer alone does nothing; shown again, it reacts', async () => {
    const view = await mount({ shown: false });
    await shortcut();
    expect(fake.recorder.asked).toBe(0);
    await view.rerender(composer({ shown: true }));
    await shortcut();
    expect(fake.recorder.log).toEqual(['start']);
  });

  it('a disabled composer (offline, session over) does not start, as its mic does not', async () => {
    await mount({ disabled: true });
    await shortcut();
    expect(fake.recorder.asked).toBe(0);
    expect(openModels).not.toHaveBeenCalled();
  });

  it('says whether a composer took it', async () => {
    expect(requestDictationToggle()).toBe(false);
    const view = await mount();
    let took = false;
    await act(async () => {
      took = requestDictationToggle();
    });
    expect(took).toBe(true);
    await act(async () => view.unmount());
    expect(requestDictationToggle()).toBe(false);
  });
});
