import { useCallback, useSyncExternalStore } from 'react';

export interface SceneFailures {
  has(scene: string): boolean;
  /** A scene failed: listeners hear it once. */
  add(scene: string): void;
  /** A new app session (tests): every scene may run again. Silent: no shell is meant to show then. */
  clear(): void;
  /** Changes with every new failure. */
  version(): number;
  subscribe(listener: () => void): () => void;
}

export function createSceneFailures(): SceneFailures {
  const failed = new Set<string>();
  const listeners = new Set<() => void>();
  let version = 0;
  return {
    has: (scene) => failed.has(scene),
    add(scene) {
      if (failed.has(scene)) return;
      failed.add(scene);
      version++;
      listeners.forEach((l) => l());
    },
    clear: () => failed.clear(),
    version: () => version,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

let app: SceneFailures | null = null;

export function appSceneFailures(): SceneFailures {
  return (app ??= createSceneFailures());
}

/** Whether a scene failed, and its failure noted (a render follows). */
export function useSceneFailures(store: SceneFailures = appSceneFailures()): { failed(scene: string): boolean; fail(scene: string): void } {
  useSyncExternalStore(store.subscribe, store.version);
  const fail = useCallback((scene: string) => store.add(scene), [store]);
  return { failed: store.has, fail };
}

export function forgetSceneFailures(): void {
  appSceneFailures().clear();
}
