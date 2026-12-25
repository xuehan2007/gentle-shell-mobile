import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { resetLanguageForTest, setLanguageForTest } from '../../i18n/store';
import { MemoryStorage } from '../../machines/store';
import { VoiceSettings, VOICE_SETTINGS_KEY } from '../../voice/settings';
import { VoiceSection } from '../VoiceSection';

let storage: MemoryStorage;
let settings: VoiceSettings;
beforeEach(() => {
  storage = new MemoryStorage();
  settings = new VoiceSettings(storage);
  setLanguageForTest('en');
});
afterEach(() => resetLanguageForTest());

async function mount() {
  await render(<VoiceSection settings={settings} />);
}
const languages = () => screen.getAllByRole('radio').map((node) => node.props.accessibilityLabel as string);
const stored = async () => JSON.parse((await storage.getItem(VOICE_SETTINGS_KEY))!) as unknown;

describe('the dictation language', () => {
  it('offers the app’s language (chosen by default), English and Spanish, and says who uses it', async () => {
    await mount();
    expect(screen.getByLabelText('Dictation language')).toBeTruthy();
    expect(languages()).toEqual(['Same as the app', 'English', 'Español', '简体中文']);
    expect(screen.getByLabelText('Same as the app').props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByText(/Whisper models use it as a hint; Parakeet detects the language by itself/)).toBeTruthy();
  });

  it('saves a choice with the voice settings', async () => {
    await mount();
    await act(async () => {
      fireEvent.press(screen.getByLabelText('English'));
    });
    expect(screen.getByLabelText('English').props.accessibilityState).toMatchObject({ selected: true });
    expect(await stored()).toEqual({ language: 'en' });
    const again = new VoiceSettings(storage);
    await again.load();
    expect(again.get()).toEqual({ language: 'en' });
  });

  it('loads a file stored with the old network key, and keeps showing a language chosen then', async () => {
    await storage.setItem(VOICE_SETTINGS_KEY, JSON.stringify({ networkFallback: true, language: 'fr' }));
    await mount();
    expect(settings.get()).toEqual({ language: 'fr' });
    expect(languages()).toEqual(['Same as the app', 'English', 'Español', '简体中文', 'French']);
    expect(screen.getByLabelText('French').props.accessibilityState).toMatchObject({ selected: true });
  });

  it.each([
    ['only the old network key', JSON.stringify({ networkFallback: true })],
    ['a broken language', JSON.stringify({ networkFallback: true, language: 42 })],
    ['a broken file', '{nope'],
  ])('%s is “Same as the app”', async (_what, raw) => {
    await storage.setItem(VOICE_SETTINGS_KEY, raw);
    await settings.load();
    expect(settings.get()).toEqual({ language: 'app' });
  });
});
