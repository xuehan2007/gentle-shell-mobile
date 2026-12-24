import type { SpeechEngine } from '../models/catalog';
import { transcriptText } from './transcript';

export interface TranscriptResult {
  result: string;
  isAborted: boolean;
  segments?: readonly { text: string }[];
}

export interface TranscribeOptions {
  language?: string;
}

export interface SpeechContext {
  transcribe(audioUri: string, options: TranscribeOptions): { stop(): Promise<void>; promise: Promise<TranscriptResult> };
  release(): Promise<void>;
}

export interface LoadableModel {
  id: string;
  engine: SpeechEngine;
  path: string;
}

export interface SpeechSession {
  readonly ready: Promise<void>;
  /** The text, or null when it was stopped. */
  transcribe(audioUri: string, language: string): Promise<string | null>;
  end(): void;
}

export interface TranscriberOptions {
  load(model: LoadableModel): Promise<SpeechContext>;
  idleMs?: number;
}

export class ModelLoadError extends Error {}

const IDLE_MS = 60_000;
const STOP_AGAIN_MS = 200;

const ignore = () => undefined;

function primaryLanguage(tag: string): string {
  return tag.split(/[-_]/)[0]!.toLowerCase();
}

/** Keeps one model in memory. Every load, transcription and release waits for the one before it. */
export class Transcriber {
  private loaded: { id: string; context: SpeechContext } | null = null;
  private readonly sessions = new Map<AbortController, string>();
  private tail: Promise<unknown> = Promise.resolve();
  private waiting = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: TranscriberOptions) {}

  open(model: LoadableModel): SpeechSession {
    const controller = new AbortController();
    const { signal } = controller;
    this.sessions.set(controller, model.id);
    const ready = this.enqueue(async () => {
      if (!signal.aborted) await this.contextOf(model);
    });
    ready.catch(ignore);
    return {
      ready,
      transcribe: (audioUri, language) =>
        this.enqueue(async () => {
          if (signal.aborted) return null;
          const context = await this.contextOf(model);
          return signal.aborted ? null : this.run(context, model.engine, audioUri, language, signal);
        }),
      end: () => {
        this.sessions.delete(controller);
        controller.abort();
        this.restIfIdle();
      },
    };
  }

  unload(): Promise<void> {
    return this.enqueue(() => this.releaseLoaded());
  }

  shutdown(): Promise<void> {
    this.stopSessions();
    return this.unload();
  }

  evict<T>(id: string, work: () => Promise<T>): Promise<T> {
    this.stopSessions(id);
    return this.enqueue(async () => {
      if (this.loaded?.id === id) await this.releaseLoaded();
      return work();
    });
  }

  private stopSessions(id?: string): void {
    for (const [controller, model] of this.sessions) if (id === undefined || model === id) controller.abort();
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    this.waiting++;
    clearTimeout(this.timer);
    const done = this.tail.then(work);
    this.tail = done.then(ignore, ignore).then(() => {
      this.waiting--;
      this.restIfIdle();
    });
    return done;
  }

  private restIfIdle(): void {
    clearTimeout(this.timer);
    if (!this.loaded || this.waiting || this.sessions.size) return;
    this.timer = setTimeout(() => void this.unload(), this.options.idleMs ?? IDLE_MS);
  }

  private async contextOf(model: LoadableModel): Promise<SpeechContext> {
    if (this.loaded?.id === model.id) return this.loaded.context;
    await this.releaseLoaded();
    let context: SpeechContext;
    try {
      context = await this.options.load(model);
    } catch (cause) {
      console.warn('The voice model did not load', model.id, cause);
      throw new ModelLoadError(undefined, { cause });
    }
    this.loaded = { id: model.id, context };
    return context;
  }

  private async releaseLoaded(): Promise<void> {
    const context = this.loaded?.context;
    this.loaded = null;
    await context?.release().catch(ignore);
  }

  private async run(context: SpeechContext, engine: SpeechEngine, audioUri: string, language: string, signal: AbortSignal): Promise<string | null> {
    const job = context.transcribe(audioUri, {
      ...(engine === 'whisper' ? { language: primaryLanguage(language) } : {}),
    });
    const stop = () => void job.stop().catch(ignore);
    let again: ReturnType<typeof setInterval> | undefined;
    // whisper.rn registers a job on its worker thread and drops a stop that arrives before that.
    const onAbort = () => {
      stop();
      again = setInterval(stop, STOP_AGAIN_MS);
    };
    signal.addEventListener('abort', onAbort);
    try {
      const answer = await job.promise;
      return signal.aborted || answer.isAborted ? null : transcriptText(answer, engine);
    } catch (error) {
      if (signal.aborted) return null;
      throw error;
    } finally {
      clearInterval(again);
      signal.removeEventListener('abort', onAbort);
    }
  }
}
