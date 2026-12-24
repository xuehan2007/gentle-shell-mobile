import { TurboModuleRegistry } from 'react-native';

import type { LoadableModel, SpeechContext } from './transcriber';

interface WhisperRn {
  initWhisper(options: { filePath: string }): Promise<SpeechContext>;
  initParakeet(options: { filePath: string }): Promise<SpeechContext>;
}

export function hasWhisper(): boolean {
  try {
    return !!TurboModuleRegistry.get('RNWhisper');
  } catch {
    return false;
  }
}

/** whisper.rn only strips `file://`, so a URI's `%20` would stay in the path. */
function plainPath(uri: string): string {
  return uri.startsWith('file://') ? decodeURIComponent(uri.slice('file://'.length)) : uri;
}

export async function loadSpeechContext({ engine, path }: LoadableModel): Promise<SpeechContext> {
  // The package's `exports` has no "." entry, so only the subpath resolves.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { initWhisper, initParakeet } = require('whisper.rn/index') as WhisperRn;
  const filePath = plainPath(path);
  const context = await (engine === 'parakeet' ? initParakeet({ filePath }) : initWhisper({ filePath }));
  return {
    transcribe: (audioUri, options) => context.transcribe(plainPath(audioUri), options),
    release: () => context.release(),
  };
}
