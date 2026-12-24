import { TurboModuleRegistry } from 'react-native';

import { hasWhisper, loadSpeechContext } from '../whisper';

const mockContext = { transcribe: jest.fn(), release: jest.fn() };
const mockInit = { initWhisper: jest.fn(async (_: unknown) => mockContext), initParakeet: jest.fn(async (_: unknown) => mockContext) };
jest.mock('whisper.rn/index', () => mockInit, { virtual: true });

afterEach(() => jest.restoreAllMocks());

it('is there only when the build has the native module', () => {
  const get = jest.spyOn(TurboModuleRegistry, 'get');
  get.mockReturnValue(null);
  expect(hasWhisper()).toBe(false);
  get.mockReturnValue({} as never);
  expect(hasWhisper()).toBe(true);
  get.mockImplementation(() => {
    throw new Error('none');
  });
  expect(hasWhisper()).toBe(false);
});

it('loads each engine with its own loader, from a plain path: iOS keeps models under “Application Support”, %20 in a URI', async () => {
  const path = 'file:///Library/Application%20Support/voice-models/a.bin';
  await loadSpeechContext({ id: 'a', engine: 'whisper', path });
  expect(mockInit.initWhisper).toHaveBeenCalledWith({ filePath: '/Library/Application Support/voice-models/a.bin' });
  await loadSpeechContext({ id: 'b', engine: 'parakeet', path });
  expect(mockInit.initParakeet).toHaveBeenCalledWith({ filePath: '/Library/Application Support/voice-models/a.bin' });
});

it('transcribes a recording from a plain path and releases the native context', async () => {
  const job = { stop: async () => undefined, promise: Promise.resolve({ result: 'hola', isAborted: false }) };
  mockContext.transcribe.mockReturnValue(job);
  const context = await loadSpeechContext({ id: 'a', engine: 'whisper', path: 'file:///a.bin' });
  expect(context.transcribe('file:///Library/Caches/my%20voice/1.wav', { language: 'es' })).toBe(job);
  expect(mockContext.transcribe).toHaveBeenCalledWith('/Library/Caches/my voice/1.wav', { language: 'es' });
  await context.release();
  expect(mockContext.release).toHaveBeenCalledTimes(1);
});
