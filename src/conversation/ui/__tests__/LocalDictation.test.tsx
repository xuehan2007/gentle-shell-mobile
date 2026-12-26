import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Profiler } from 'react';
import { AppState, StyleSheet } from 'react-native';

import { MemoryStorage } from '../../../machines/store';
import { setAppLocalVoice } from '../../../voice/local/app';
import { fakeVoice, type FakeVoice } from '../../../voice/local/testing/voice';
import { setAppVoiceSettings, VoiceSettings } from '../../../voice/settings';
import { Composer } from '../Composer';

jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));
jest.mock('expo-file-system', () => ({ File: class {} }));
jest.mock('expo-image-manipulator', () => ({ SaveFormat: {}, ImageManipulator: {} }));

const BASE = 'whisper-base';
const MIC = 'Voice dictation';
const input = () => screen.getByLabelText('Message to the agent');
const press = (label: string) =>
  act(async () => {
    fireEvent.press(screen.getByLabelText(label));
  });

let fake: FakeVoice;
beforeEach(() => {
  jest.useFakeTimers();
  setAppVoiceSettings(new VoiceSettings(new MemoryStorage()));
});
afterEach(() => {
  setAppLocalVoice(undefined);
  setAppVoiceSettings(null);
  jest.useRealTimers();
});

async function mount() {
  fake = fakeVoice({ installed: [BASE] });
  await fake.voice.store.select(BASE);
  setAppLocalVoice(fake.voice);
  const onSend = jest.fn(async () => undefined);
  const view = await render(<Composer disabled={false} working={false} waits={false} onSend={onSend} onStop={async () => undefined} initialText="Hello world" />);
  await fireEvent(input(), 'selectionChange', { nativeEvent: { selection: { start: 5, end: 5 } } });
  return { onSend, view };
}

async function transcribing() {
  const mounted = await mount();
  await press(MIC);
  expect(screen.getByText('Listening…')).toBeTruthy();
  await press('Stop and transcribe');
  return mounted;
}

const answer = (text: string) =>
  act(async () => {
    fake.speech.answer(text);
  });

it('records, says it is transcribing and writes at the cursor, never sending', async () => {
  const { onSend } = await transcribing();
  expect(screen.getByText('Transcribing…')).toBeTruthy();
  expect(screen.queryByText('Listening…')).toBeNull();
  expect(screen.getByLabelText(MIC).props.accessibilityState).toMatchObject({ disabled: true, busy: true });
  expect(input().props.value).toBe('Hello world');
  await answer(' big');
  expect(input().props.value).toBe('Hello big world');
  expect(screen.queryByText('Transcribing…')).toBeNull();
  expect(onSend).not.toHaveBeenCalled();
  expect(fake.recorder.files.size).toBe(0);
});

it.each([
  ['the cancel control', () => press('Cancel dictation')],
  ['Escape', () => act(async () => void fireEvent(input(), 'keyPress', { nativeEvent: { key: 'Escape' } }))],
])('cancels while transcribing with %s', async (_what, cancel) => {
  await transcribing();
  await cancel();
  expect(fake.speech.jobs[0]!.stops).toBe(1);
  await answer('late');
  expect(input().props.value).toBe('Hello world');
  expect(screen.queryByText('Transcribing…')).toBeNull();
  expect(fake.recorder.files.size).toBe(0);
});

it('Send waits for the dictation, so no words are lost', async () => {
  const { onSend } = await mount();
  const sendDisabled = () => screen.getByLabelText('Send').props.accessibilityState.disabled;
  expect(sendDisabled()).toBe(false);
  await press(MIC);
  expect(sendDisabled()).toBe(true);
  await press('Send');
  await press('Stop and transcribe');
  expect(sendDisabled()).toBe(true);
  await press('Send');
  expect(onSend).not.toHaveBeenCalled();
  await answer('big');
  await press('Send');
  expect(onSend).toHaveBeenCalledWith('Hello big world', []);
});

it('unmounting stops the transcription and deletes the recording', async () => {
  const { view } = await transcribing();
  await act(async () => view.unmount());
  expect(fake.speech.jobs[0]!.stops).toBe(1);
  await answer('late');
  expect(fake.recorder.files.size).toBe(0);
});

describe('leaving the app', () => {
  let listeners: ((state: string) => void)[];
  let spy: jest.SpyInstance;
  const appGoes = (state: string) => act(async () => listeners.forEach((fn) => fn(state)));
  beforeEach(() => {
    listeners = [];
    spy = jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, fn: (state: string) => void) => {
      listeners.push(fn);
      return { remove: () => undefined };
    }) as unknown as typeof AppState.addEventListener);
  });
  afterEach(() => spy.mockRestore());

  it('while listening: says it is transcribing, writes nothing while away and the text on return, never sending', async () => {
    const { onSend } = await mount();
    await press(MIC);
    await appGoes('background');
    expect(fake.recorder.capturing).toBe(false);
    expect(screen.getByText('Transcribing…')).toBeTruthy();
    expect(screen.queryByText('Listening…')).toBeNull();
    expect(screen.queryByText('0:00')).toBeNull();
    expect(input().props.value).toBe('Hello world');
    expect(fake.speech.jobs).toEqual([]);
    expect(fake.speech.log.at(-1)).toBe(`release ${BASE}`);
    await appGoes('active');
    expect(screen.getByText('Transcribing…')).toBeTruthy();
    await answer('big');
    expect(input().props.value).toBe('Hello big world');
    expect(screen.queryByTestId('dictation-line')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(fake.recorder.files.size).toBe(0);
    expect(onSend).not.toHaveBeenCalled();
  });

  it('while transcribing: writes nothing while away and the whole text once on return', async () => {
    await transcribing();
    await appGoes('background');
    await answer('late');
    expect(input().props.value).toBe('Hello world');
    expect(fake.recorder.files.size).toBe(1);
    expect(fake.speech.log.at(-1)).toBe(`release ${BASE}`);
    await appGoes('active');
    await answer('big');
    expect(input().props.value).toBe('Hello big world');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(fake.recorder.files.size).toBe(0);
  });

  it.each([
    ['the cancel control', async () => press('Cancel dictation')],
    ['unmounting', async (view: Awaited<ReturnType<typeof mount>>['view']) => act(async () => view.unmount())],
  ])('%s discards the kept recording', async (_what, discard) => {
    const { view } = await mount();
    await press(MIC);
    await appGoes('background');
    expect(fake.recorder.files.size).toBe(1);
    await discard(view);
    expect(fake.recorder.files.size).toBe(0);
    expect(fake.speech.jobs).toEqual([]);
  });
});

it('says when the model does not load', async () => {
  await mount();
  fake.speech.loadError = new Error('bad');
  await press(MIC);
  expect(screen.getByText('The voice model couldn’t be loaded. Try again, or choose a smaller one in Settings › General › Voice models.')).toBeTruthy();
  expect(fake.recorder.capturing).toBe(false);
});

it('keeps the line’s height and its waveform from listening to transcribing', async () => {
  const HIDDEN = { includeHiddenElements: true };
  const height = () => StyleSheet.flatten(screen.getByTestId('dictation-line').props.style).height;
  await mount();
  await press(MIC);
  const listening = height();
  expect(listening).toEqual(expect.any(Number));
  expect(fake.recorder.levelListeners.size).toBe(1);
  expect(screen.getByText('0:00')).toBeTruthy();
  await press('Stop and transcribe');
  expect(height()).toBe(listening);
  expect(screen.getByTestId('voice-waveform', HIDDEN)).toBeTruthy();
  expect(screen.queryByText('0:00')).toBeNull();
  expect(fake.recorder.levelListeners.size).toBe(0);
  await answer('big');
});

describe('the live waveform', () => {
  const HIDDEN = { includeHiddenElements: true };
  const advance = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));
  const measure = () => fireEvent(screen.getByTestId('voice-waveform', HIDDEN), 'layout', { nativeEvent: { layout: { width: 200, height: 28, x: 0, y: 0 } } });
  const tallest = () =>
    Math.max(...screen.getAllByTestId('voice-bar', HIDDEN).map((el) => (el.props.jestAnimatedStyle as { value: { transform: { scaleY: number }[] } }).value.transform[0]!.scaleY));

  it('draws the voice without rendering the composer again, and starts quiet the next time', async () => {
    fake = fakeVoice({ installed: [BASE] });
    await fake.voice.store.select(BASE);
    setAppLocalVoice(fake.voice);
    const renders = jest.fn();
    await render(
      <Profiler id="composer" onRender={renders}>
        <Composer disabled={false} working={false} waits={false} onSend={async () => undefined} onStop={async () => undefined} />
      </Profiler>,
    );
    await press(MIC);
    await measure();
    await advance(50);
    const quiet = tallest();
    const before = renders.mock.calls.length;
    for (let i = 0; i < 6; i++) {
      await act(async () => fake.recorder.level(0.6));
      await advance(80);
    }
    expect(tallest()).toBeGreaterThan(quiet * 3);
    expect(renders.mock.calls.length).toBe(before);
    await press('Cancel dictation');
    expect(screen.queryByTestId('voice-waveform', HIDDEN)).toBeNull();
    await press(MIC);
    await measure();
    await advance(200);
    expect(tallest()).toBeCloseTo(quiet);
  });

  it('counts the time while listening, from zero on each start', async () => {
    await mount();
    await press(MIC);
    await advance(7000);
    expect(StyleSheet.flatten(screen.getByText('0:07').props.style)).toMatchObject({ fontVariant: ['tabular-nums'] });
    await advance(58_000);
    expect(screen.getByText('1:05')).toBeTruthy();
    await press('Cancel dictation');
    await press(MIC);
    expect(screen.getByText('0:00')).toBeTruthy();
  });

  it('keeps the cancel control at 44 points', async () => {
    await mount();
    await press(MIC);
    const { width, height } = StyleSheet.flatten(screen.getByLabelText('Cancel dictation').props.style);
    expect(width).toBeGreaterThanOrEqual(44);
    expect(height).toBeGreaterThanOrEqual(44);
  });
});

it('gives the listening text its own place beside the waveform, in a readable colour', async () => {
  await mount();
  await press(MIC);
  const style = StyleSheet.flatten(screen.getByText('Listening…').props.style);
  expect(style.position).toBeUndefined();
  expect(style.color).toBe(StyleSheet.flatten(screen.getByText('0:00').props.style).color);
});

it('shows a warning above the message box, where the listening line was', async () => {
  await transcribing();
  await answer('');
  const shown = JSON.stringify(screen.toJSON());
  const warning = shown.indexOf('No speech was heard');
  expect(warning).toBeGreaterThan(-1);
  expect(warning).toBeLessThan(shown.indexOf('Message to the agent'));
});

it('shows a failed send above the message box too', async () => {
  const onSend = jest.fn().mockRejectedValue(new Error('The machine is offline'));
  setAppLocalVoice(null);
  await render(<Composer disabled={false} working={false} waits={false} onSend={onSend} onStop={async () => undefined} initialText="Hello" />);
  await press('Send');
  const shown = JSON.stringify(screen.toJSON());
  expect(shown.indexOf('The machine is offline')).toBeGreaterThan(-1);
  expect(shown.indexOf('The machine is offline')).toBeLessThan(shown.indexOf('Message to the agent'));
});
