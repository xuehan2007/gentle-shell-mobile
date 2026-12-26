import { AppState } from 'react-native';

import type { FleetSnapshot } from '../machines/fleet';
import type { KeyValueStorage } from '../machines/store';
import type { TabsState } from '../state/tabs';
import { keepPendingAnswer } from './answers';
import type { Notifier, TapTarget } from './notifier';
import { changeState, dedupeKey } from './push/route';
import { changes, notificationOf, statesOf, type Change, type States } from './transitions';

export const NOTIFICATIONS_KEY = 'gentle-shell-mobile/notifications/v1';

export interface NotificationsState {
  muted?: readonly Change[];
  enabled: boolean;
  denied: boolean;
  busy: boolean;
  error: string | null;
}

export interface PhoneNotificationsOptions {
  fleet: { snapshot(): FleetSnapshot; subscribe(listener: () => void): () => void };
  tabs: { snapshot(): TabsState };
  storage: KeyValueStorage;
  notifier: Notifier;
  foreground?: () => boolean;
}

export interface ShownLedger {
  seen(key: string): boolean;
  mark(key: string): void;
}

const appActive = () => AppState.currentState === 'active';

export class PhoneNotifications {
  private current: NotificationsState = { enabled: false, denied: false, busy: false, error: null };
  private readonly listeners = new Set<() => void>();
  private before: States = new Map();
  private stops: (() => void)[] = [];
  private handler: ((target: TapTarget) => void) | null = null;
  private pendingTap: TapTarget | null = null;
  private readonly foreground: () => boolean;
  private ledger: ShownLedger | null = null;

  constructor(readonly options: PhoneNotificationsOptions) {
    this.foreground = options.foreground ?? appActive;
  }

  async start(): Promise<void> {
    const { fleet, notifier } = this.options;
    this.before = statesOf(fleet.snapshot().machines);
    this.stops.push(fleet.subscribe(() => this.fleetChanged()));
    if (!(await this.readKept())) return;
    this.listenTaps();
    try {
      const permission = await notifier.permission();
      if (permission === 'granted') {
        await notifier.prepare();
        this.set({ enabled: true, denied: false });
      } else {
        this.set({ enabled: false, denied: permission === 'denied' });
        await this.keep(false);
      }
    } catch {
      this.set({ enabled: false });
    }
  }

  stop(): void {
    for (const stop of this.stops.splice(0)) stop();
    this.listeningTaps = false;
    this.handler = null;
  }

  state = (): NotificationsState => this.current;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  async setEnabled(on: boolean): Promise<void> {
    if (!on) {
      this.set({ enabled: false, error: null });
      await this.keep(false);
      return;
    }
    const { notifier } = this.options;
    this.set({ busy: true, error: null });
    this.listenTaps();
    try {
      // The channel first: Android 13 shows the permission dialog only once the app has one.
      await notifier.prepare();
      const permission = await notifier.request();
      const granted = permission === 'granted';
      this.set({ enabled: granted, denied: !granted, busy: false });
      await this.keep(granted);
    } catch (error) {
      this.set({ enabled: false, busy: false, error: error instanceof Error ? error.message : String(error) });
      await this.keep(false);
    }
  }

  routeTaps(handler: (target: TapTarget) => void): () => void {
    this.handler = handler;
    const waiting = this.pendingTap;
    this.pendingTap = null;
    if (waiting) handler(waiting);
    return () => {
      if (this.handler === handler) this.handler = null;
    };
  }

  setDedupe(ledger: ShownLedger | null): void {
    this.ledger = ledger;
  }

  tap(target: TapTarget): void {
    this.tapped(target);
  }

  private listeningTaps = false;

  private listenTaps(): void {
    if (this.listeningTaps) return;
    this.listeningTaps = true;
    try {
      this.stops.push(this.options.notifier.onTap((target) => this.tapped(target)));
    } catch {
    }
  }

  private tapped(target: TapTarget): void {
    if (!this.options.fleet.snapshot().machines.some((m) => m.machine.id === target.machineId)) return;
    // A live update's Approve or Deny: kept for the session to offer, never sent from here.
    if (target.answer) keepPendingAnswer(target.machineId, target.sessionId, target.answer);
    if (this.handler) this.handler(target);
    else this.pendingTap = target;
  }

  private fleetChanged(): void {
    const machines = this.options.fleet.snapshot().machines;
    const after = statesOf(machines);
    const found = changes(this.before, after);
    // A machine out of reach (the tunnel dropped, the phone moved networks)
    // keeps its sessions' last known state, so a turn that ended or asked
    // while the phone was away still notifies once it is back. Sessions of a
    // machine that is reachable again and no longer lists them are forgotten.
    const merged: States = new Map(this.before);
    for (const key of [...merged.keys()]) {
      const seen = merged.get(key)!;
      const machine = machines.find((m) => m.machine.id === seen.machineId);
      if (machine && machine.state === 'connected' && !after.has(key)) merged.delete(key);
    }
    for (const [key, seen] of after) merged.set(key, seen);
    this.before = merged;
    if (!this.current.enabled) return;
    const shown = this.foreground() ? this.options.tabs.snapshot().active : null;
    for (const { key, seen, change } of found) {
      if (this.current.muted?.includes(change)) continue;
      const once = dedupeKey(seen.sessionId, changeState(change));
      if (this.ledger?.seen(once)) continue;
      this.ledger?.mark(once);
      if (key === shown) continue;
      this.options.notifier.present(notificationOf(seen, change)).catch(() => undefined);
    }
  }

  private async readKept(): Promise<boolean> {
    try {
      const raw = await this.options.storage.getItem(NOTIFICATIONS_KEY);
      if (!raw) return false;
      const value = JSON.parse(raw);
      if (Array.isArray(value?.muted)) {
        const events: Change[] = ['needs-you', 'failed', 'finished'];
        this.set({ muted: events.filter((event) => value.muted.includes(event)) });
      }
      return value?.enabled === true;
    } catch {
      return false;
    }
  }

  async setEvent(change: Change, on: boolean): Promise<void> {
    const muted = new Set(this.current.muted);
    if (on) muted.delete(change);
    else muted.add(change);
    this.set({ muted: [...muted] });
    await this.keep(this.current.enabled);
  }

  private async keep(enabled: boolean): Promise<void> {
    const muted = this.current.muted;
    const value = muted?.length ? { enabled, muted } : { enabled };
    await this.options.storage.setItem(NOTIFICATIONS_KEY, JSON.stringify(value)).catch(() => undefined);
  }

  private set(part: Partial<NotificationsState>): void {
    this.current = { ...this.current, ...part };
    for (const listener of [...this.listeners]) listener();
  }
}
