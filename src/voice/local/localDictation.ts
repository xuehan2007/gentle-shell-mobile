import type { DictationNotice, DictationSink, DictationState } from '../dictation';
import type { ModelStore, SelectedModel } from '../models/store';
import type { DictationRecorder, EndReason } from './recorder';
import { ModelLoadError, type LoadableModel, type SpeechSession, type Transcriber } from './transcriber';

export interface LocalDictationOptions {
  recorder: DictationRecorder;
  transcriber: Pick<Transcriber, 'open'>;
  models: Pick<ModelStore, 'resolveSelected'>;
  language(): Promise<string>;
  sink: DictationSink;
  onLevel(level: number): void;
  onNoModel(): void;
}

type Outcome = { text: string } | { notice: DictationNotice };

const SILENT_PEAK = 0.005;
const RETURN_MS = 1_000;

const RECORDER_NOTICE: Record<string, DictationNotice> = {
  ERR_PERMISSION: 'denied',
  ERR_BUSY: 'busy',
  ERR_CAPTURE: 'capture',
};

function recorderNotice(error: unknown): DictationNotice {
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
  return RECORDER_NOTICE[code] ?? 'failed';
}

export class LocalDictation {
  private current: DictationState = 'idle';
  private session = 0;
  private capturing = false;
  private asking = false;
  private away = false;
  private returned: () => void = () => undefined;
  private microphone: Promise<unknown> = Promise.resolve();
  private subscriptions: { remove(): void }[] = [];
  private model: LoadableModel | null = null;
  private speech: SpeechSession | null = null;

  constructor(private readonly options: LocalDictationOptions) {}

  get state(): DictationState {
    return this.current;
  }

  toggle(): void {
    if (this.current === 'idle') void this.start();
    else if (this.current === 'listening') this.stop();
    else if (this.current === 'starting') this.cancel();
  }

  stop(): void {
    if (this.current === 'listening' && this.model) void this.transcribe(this.model);
  }

  cancel(): void {
    if (this.current === 'idle') return;
    this.close();
    this.set('idle');
  }

  leave(): void {
    this.away = true;
    // Android pauses the app while the permission dialog shows, so only the answer can tell.
    if (this.asking) return;
    if (this.current === 'starting') return this.cancel();
    this.stop();
    this.endSpeech();
  }

  enter(): void {
    this.away = false;
    this.returned();
  }

  private set(state: DictationState): void {
    this.current = state;
    this.options.sink.state(state);
  }

  private unsubscribe(): void {
    for (const subscription of this.subscriptions.splice(0)) subscription.remove();
  }

  private close(): void {
    this.session++;
    this.asking = false;
    this.unsubscribe();
    if (this.capturing) this.microphone = this.options.recorder.abort().catch(() => undefined);
    this.capturing = false;
    this.endSpeech();
    this.returned();
  }

  private endSpeech(): void {
    this.speech?.end();
    this.speech = null;
  }

  private refuse(notice: DictationNotice): void {
    this.close();
    this.options.sink.notice(notice);
    this.set('idle');
  }

  private async inFront(): Promise<boolean> {
    if (!this.away) return true;
    const deadline = Date.now() + RETURN_MS;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, RETURN_MS);
      this.returned = () => {
        clearTimeout(timer);
        resolve();
      };
    });
    // Android pauses timers in the background, so coming back late can end the wait instead.
    return !this.away && Date.now() < deadline;
  }

  private awayDuring(id: number): boolean {
    return this.away && id === this.session;
  }

  private returnOrClose(): Promise<void> {
    return new Promise((resolve) => {
      this.returned = resolve;
    });
  }

  private async start(): Promise<void> {
    const id = ++this.session;
    const stale = () => id !== this.session;
    const { models, recorder, sink, transcriber, onNoModel } = this.options;
    this.set('starting');
    sink.notice(null);
    const chosen = await models.resolveSelected().catch((): 'missing' => 'missing');
    if (stale()) return;
    if (!chosen || chosen === 'missing') {
      this.cancel();
      return onNoModel();
    }
    this.asking = true;
    const granted = await recorder.permission();
    if (stale()) return;
    if (!granted) return this.refuse('denied');
    const inFront = await this.inFront();
    if (stale()) return;
    if (!inFront) return this.cancel();
    this.asking = false;
    await this.microphone;
    if (stale()) return;

    let early: EndReason | null = null;
    this.subscriptions.push(
      recorder.onEnded((reason) => {
        if (stale()) return;
        if (this.capturing) this.onEnded(reason);
        else early = reason;
      }),
      recorder.onLevel((level) => {
        if (!stale() && this.current === 'listening') this.options.onLevel(level);
      }),
    );
    const opened = recorder.start().then(() => {
      if (stale()) return recorder.abort();
      this.capturing = true;
    });
    this.microphone = opened.catch(() => undefined);
    try {
      await opened;
    } catch (error) {
      if (!stale()) this.refuse(recorderNotice(error));
      return;
    }
    if (stale()) return;
    this.listen(id, transcriber, chosen);
    if (early) this.onEnded(early);
  }

  private listen(id: number, transcriber: LocalDictationOptions['transcriber'], { model, path }: SelectedModel): void {
    this.model = { id: model.id, engine: model.engine, path };
    const speech = transcriber.open(this.model);
    this.speech = speech;
    this.set('listening');
    speech.ready.catch(() => {
      if (id === this.session && this.current === 'listening') this.refuse('voice-model-failed');
    });
  }

  private onEnded(reason: EndReason): void {
    if (reason === 'failed') this.refuse('capture');
    else this.stop();
  }

  private async transcribe(model: LoadableModel): Promise<void> {
    const id = this.session;
    const { recorder, sink } = this.options;
    this.capturing = false;
    this.unsubscribe();
    const stopped = recorder.stop();
    this.microphone = stopped.catch(() => undefined);
    this.set('transcribing');

    const outcome = await stopped.then(
      async ({ uri, peak }): Promise<Outcome> => {
        try {
          return peak < SILENT_PEAK ? { text: '' } : await this.textOf(uri, model, id);
        } finally {
          recorder.discard(uri);
        }
      },
      (error: unknown): Outcome => ({ notice: recorderNotice(error) }),
    );
    while (this.awayDuring(id)) await this.returnOrClose();
    if (id !== this.session) return;
    if ('notice' in outcome) return this.refuse(outcome.notice);
    if (!outcome.text) return this.refuse('no-speech');
    this.close();
    sink.done(outcome.text);
    sink.notice(null);
    this.set('idle');
  }

  private async textOf(uri: string, model: LoadableModel, id: number): Promise<Outcome> {
    for (;;) {
      while (this.awayDuring(id)) await this.returnOrClose();
      if (id !== this.session) return { text: '' };
      const speech = (this.speech ??= this.options.transcriber.open(model));
      const outcome = await this.attempt(speech, uri);
      const leftMeanwhile = this.speech !== speech;
      if ('text' in outcome || !leftMeanwhile) return outcome;
    }
  }

  private async attempt(speech: SpeechSession, uri: string): Promise<Outcome> {
    try {
      const text = await speech.transcribe(uri, await this.options.language());
      return text === null ? { notice: 'failed' } : { text };
    } catch (error) {
      return { notice: error instanceof ModelLoadError ? 'voice-model-failed' : 'failed' };
    }
  }
}
