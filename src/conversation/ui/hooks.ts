import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import type { ConnectionState } from '../../relay/client';
import type { SessionEntry } from '../../relay/protocol';
import type { DraftStore } from '../drafts';
import type { ConversationRelay } from '../relayPort';
import { retainConversation, sharedConversation } from '../follow';
import { PromptQueue, type QueueState } from '../queue';
import type { ConversationSession, ConversationView } from '../session';

export function usePromptQueue(session: ConversationSession): QueueState & Pick<PromptQueue, 'edit' | 'sendNow' | 'stop' | 'dismissGone'> {
  const queue = useMemo(() => new PromptQueue(session), [session]);
  useEffect(() => () => queue.dispose(), [queue]);
  const state = useSyncExternalStore(queue.subscribe, queue.getState);
  return { ...state, edit: queue.edit, sendNow: queue.sendNow, stop: queue.stop, dismissGone: queue.dismissGone };
}

export function useConversation(relay: ConversationRelay, sessionId: string): { session: ConversationSession; view: ConversationView } {
  const session = useMemo(() => sharedConversation(relay, sessionId), [relay, sessionId]);
  useEffect(() => {
    const release = retainConversation(relay, session);
    const watch = AppState.addEventListener?.('change', (state) => {
      if (state === 'background') session.suspend();
      else if (state === 'active') session.resume();
    });
    return () => {
      watch?.remove();
      release();
    };
  }, [relay, session]);
  const view = useSyncExternalStore(
    (onChange) => {
      const off = session.subscribe(onChange);
      return () => void off();
    },
    () => session.view,
  );
  return { session, view };
}

export function useRelayState(relay: ConversationRelay): ConnectionState {
  return useSyncExternalStore(
    (onChange) => {
      const off = relay.onState(onChange);
      return () => void off();
    },
    () => relay.state,
  );
}

export function useLiveSession(relay: ConversationRelay, sessionId: string): SessionEntry | null {
  return useSyncExternalStore(
    (onChange) => {
      const off = relay.subscribe((message) => {
        if (message.type === 'sessions') onChange();
      });
      return () => void off();
    },
    () => relay.sessions?.find((s) => s.id === sessionId) ?? null,
  );
}

export function useDraftsLoaded<I>(store: DraftStore<I>): boolean {
  const [loaded, setLoaded] = useState(store.loaded);
  useEffect(() => {
    let live = true;
    store.load().then(() => {
      if (live) setLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [store]);
  return loaded || store.loaded;
}

export function useNow(ms: number, active = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(timer);
  }, [ms, active]);
  return active ? now : 0;
}

export class Expanded {
  private readonly open = new Set<string>();
  private readonly listeners = new Set<() => void>();
  version = 0;

  has = (key: string): boolean => this.open.has(key);

  toggle = (key: string): void => {
    if (!this.open.delete(key)) this.open.add(key);
    this.version++;
    for (const listener of [...this.listeners]) listener();
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
}

export const ExpandedContext = createContext<Expanded>(new Expanded());

export function useExpanded(key: string): [boolean, () => void] {
  const store = useContext(ExpandedContext);
  const open = useSyncExternalStore(store.subscribe, () => store.has(key));
  return [open, () => store.toggle(key)];
}

/** The fold store, re-rendering the caller on every toggle (the list's layout depends on runs' folds). */
export function useExpandedStore(): Expanded {
  const store = useContext(ExpandedContext);
  const [, setVersion] = useState(0);
  useEffect(() => store.subscribe(() => setVersion((v) => v + 1)), [store]);
  return store;
}

export class ThoughtClock {
  private readonly spans = new Map<string, { start: number; end: number | null }>();
  private readonly listeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  span = (id: string): { start: number; end: number | null } | undefined => this.spans.get(id);

  mark(id: string, live: boolean, now: number): void {
    const span = this.spans.get(id);
    if (!span && live) this.spans.set(id, { start: now, end: null });
    else if (span && !live && span.end == null) this.spans.set(id, { ...span, end: now });
    else return;
    for (const listener of [...this.listeners]) listener();
  }
}

export const ThoughtClockContext = createContext<ThoughtClock>(new ThoughtClock());

export const TurnContext = createContext<{ startedAt: number | null; rate?: number | null }>({ startedAt: null, rate: null });

export const ThinkingContext = createContext(true);

/**
 * A row fades in only within `APPEAR_WINDOW` (300 ms) of first showing, never again when it scrolls
 * back into view.
 */
export function bornClock(windowMs = 300): (key: string) => boolean {
  const born = new Map<string, number>();
  return (key: string) => {
    const now = Date.now();
    let at = born.get(key);
    if (at === undefined) {
      at = now;
      born.set(key, at);
    }
    return now - at < windowMs;
  };
}

