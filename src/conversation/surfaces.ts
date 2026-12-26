import { t, type TextKey } from '../i18n';
import { eventPrompt, type GenUiEvent } from '../genui/events';
import { parseSurface } from '../genui/types';
import { systemClock, type Clock, type TimerHandle } from '../relay/clock';
import type { Item, ToolItem } from './types';

export const GENUI_TOOL = 'gentle_ui';
export const GENUI_EVENT_MESSAGE = 'gentle-ui.event';
export const GENUI_OUTCOME_WIDGET = 'gentle-ui.outcome';

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v);

export interface SurfaceEntry {
  id: string;
  /** The key of the item its card is drawn at: its latest call (or inserted template's message). */
  anchor: string;
  version: number;
  closed: boolean;
  details: Rec;
  error: string | null;
}

function versionOf(item: Item): Rec | null {
  let details: unknown;
  if (item.kind === 'tool' && item.name === GENUI_TOOL) details = item.details;
  else if (item.kind === 'custom' && item.customType === GENUI_EVENT_MESSAGE) details = item.details;
  else return null;
  return isRec(details) && typeof details.id === 'string' && details.id ? details : null;
}

const versionNumber = (details: Rec) => (typeof details.version === 'number' && details.version >= 0 ? Math.trunc(details.version) : 0);

export function selectSurfaces(items: readonly Item[]): SurfaceEntry[] {
  const latest = new Map<string, Rec>();
  const homes = new Map<string, string>();
  for (const item of items) {
    const details = versionOf(item);
    if (item.kind === 'custom' && details && details.inserted === true) homes.set(details.id as string, item.key);
    if (item.kind === 'tool' && item.name === GENUI_TOOL) {
      const named = details ? (details.id as string) : typeof item.args?.id === 'string' && item.args.id ? item.args.id : null;
      if (named) homes.set(named, item.key);
    }
    if (details) latest.set(details.id as string, details);
  }
  const out: SurfaceEntry[] = [];
  for (const [id, details] of latest) {
    const anchor = homes.get(id);
    if (!anchor) continue;
    const parsed = parseSurface(details);
    out.push({ id, anchor, version: versionNumber(details), closed: details.closed === true, details, error: parsed.ok ? null : parsed.error });
  }
  return out;
}

const KIND_TITLES = new Set(['table', 'form', 'checklist', 'kanban', 'chart', 'review', 'sequence', 'erd', 'state', 'timeline', 'diagram', 'html']);

const kindTitle = (kind: string): string => (KIND_TITLES.has(kind) ? t(`genui.panel.title.${kind}` as TextKey) : '');

export interface GenUiRow {
  kind: 'drawing' | 'failed' | 'closed' | 'superseded';
  title: string;
  text: string;
}

export function genuiRow(item: ToolItem, entries: readonly SurfaceEntry[]): GenUiRow | null {
  const details = versionOf(item);
  const args = item.args ?? {};
  const pick = (v: unknown) => (typeof v === 'string' && v ? v : '');
  const title = pick(details?.title) || pick(args.title) || kindTitle(pick(args.kind)) || t('genui.panel.title.diagram');
  if (item.status === 'running' && !details) return { kind: 'drawing', title, text: t('genui.surface.drawing') };
  if (item.status === 'failed') return { kind: 'failed', title, text: item.output };
  if (details?.closed === true) return { kind: 'closed', title, text: t('genui.surface.closed') };
  const home = entries.find((e) => e.anchor === item.key);
  if (home && !home.closed) return null;
  return { kind: 'superseded', title, text: `v${details ? versionNumber(details) : 0} · ${t('genui.surface.updated_below')}` };
}

export function eventCardTitle(details: unknown): string {
  const d = isRec(details) ? details : {};
  const title = typeof d.title === 'string' && d.title ? d.title : t('genui.panel.title.diagram');
  if (d.request === 'docs') return `${t('genui.event.docs_prefix')} ${title} ${t('genui.event.docs_suffix')}${typeof d.format === 'string' ? ` · ${t('genui.event.docs_as')} ${d.format}` : ''}`;
  if (d.inserted === true) return `${t('genui.event.inserted_prefix')} ${title} ${t('genui.event.inserted_suffix')}`;
  if (d.kind === 'html') return `${t('genui.event.from_prefix')} ${title}`;
  if (d.kind === 'review') return `${t('genui.event.reviewed_prefix')} ${title}`;
  return `${t('genui.event.edited_prefix')} ${title}`;
}

export interface SurfaceOutcome {
  id: string;
  version: number;
  ok: boolean;
  error: string;
}

export function surfaceOutcome(record: unknown): SurfaceOutcome | null {
  if (!isRec(record) || record.type !== 'extension_ui_request' || record.method !== 'setWidget' || record.widgetKey !== GENUI_OUTCOME_WIDGET) return null;
  const lines = record.widgetLines;
  if (!Array.isArray(lines) || typeof lines[0] !== 'string') return null;
  let line: unknown;
  try {
    line = JSON.parse(lines[0]);
  } catch {
    return null;
  }
  if (!isRec(line) || typeof line.id !== 'string' || !line.id || typeof line.ok !== 'boolean') return null;
  const version = typeof line.version === 'number' ? line.version : 0;
  if (line.ok) return { id: line.id, version, ok: true, error: '' };
  const error = typeof line.error === 'string' && line.error.trim() ? line.error : 'the extension rejected the edits';
  return { id: line.id, version, ok: false, error };
}

export type SendStatus = { state: 'sending' } | { state: 'waiting' } | { state: 'failed'; error: string };

interface Pending {
  event: GenUiEvent;
  text: string;
  status: SendStatus;
}

export const SURFACE_ANSWER_LIMIT_MS = 15000;

/** The send state of each surface, by id, outside the rows (a virtualized row keeps it). */
export class SurfaceSends {
  private readonly pending = new Map<string, Pending>();
  private readonly limits = new Map<string, TimerHandle>();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly prompt: (text: string) => Promise<unknown>,
    private readonly clock: Clock = systemClock,
  ) {}

  status(id: string): SendStatus | undefined {
    return this.pending.get(id)?.status;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  send = (event: GenUiEvent): Promise<void> => {
    const known = this.pending.get(event.id);
    if (known && known.status.state !== 'failed') return Promise.resolve();
    return this.go({ event, text: eventPrompt(event), status: { state: 'sending' } });
  };

  retry = (id: string): Promise<void> => {
    const known = this.pending.get(id);
    if (!known || known.status.state !== 'failed') return Promise.resolve();
    return this.go({ ...known, status: { state: 'sending' } });
  };

  outcome(outcome: SurfaceOutcome): void {
    const known = this.pending.get(outcome.id);
    if (!known || known.event.version !== outcome.version) return;
    if (outcome.ok) this.drop(outcome.id);
    else this.put(outcome.id, { ...known, status: { state: 'failed', error: outcome.error } });
    this.emit();
  }

  /** The surfaces' latest versions: a newer version than the one edited ends its wait. */
  versions(latest: ReadonlyMap<string, number>): void {
    let changed = false;
    for (const [id, known] of this.pending) {
      const version = latest.get(id);
      if (version != null && version > known.event.version) {
        this.drop(id);
        changed = true;
      }
    }
    if (changed) this.emit();
  }

  /** The attachment ended: the host gives an outcome only to the attachment that sent the edit. */
  detached(): void {
    const waiting = [...this.pending].filter(([, known]) => known.status.state === 'waiting');
    for (const [id, known] of waiting) this.unanswered(id, known);
    if (waiting.length) this.emit();
  }

  dispose(): void {
    for (const id of [...this.pending.keys()]) this.drop(id);
  }

  private unanswered(id: string, known: Pending): void {
    this.put(id, { ...known, status: { state: 'failed', error: t('native.genui.no_answer') } });
  }

  private put(id: string, next: Pending): void {
    this.drop(id);
    this.pending.set(id, next);
    if (next.status.state !== 'waiting') return;
    const expire = () => {
      this.unanswered(id, next);
      this.emit();
    };
    this.limits.set(id, this.clock.setTimeout(expire, SURFACE_ANSWER_LIMIT_MS));
  }

  private drop(id: string): void {
    this.pending.delete(id);
    if (!this.limits.has(id)) return;
    this.clock.clearTimeout(this.limits.get(id));
    this.limits.delete(id);
  }

  private async go(next: Pending): Promise<void> {
    const id = next.event.id;
    this.put(id, next);
    this.emit();
    try {
      await this.prompt(next.text);
      if (this.pending.get(id) !== next) return; // answered, or a newer version, meanwhile
      this.put(id, { ...next, status: { state: 'waiting' } });
    } catch (err) {
      if (this.pending.get(id) !== next) return;
      this.put(id, { ...next, status: { state: 'failed', error: t('native.genui.not_sent', { error: err instanceof Error ? err.message : String(err) }) } });
    }
    this.emit();
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }
}
