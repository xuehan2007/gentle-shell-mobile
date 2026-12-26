import { useCallback, useEffect, useReducer } from 'react';

import type { FloatingShell } from './FloatingTerminal';
import type { MessageSource } from './hosts';
import { normalizeFolder } from './sidebar';

/** Where a new floating terminal opens: the shown machine, in the shown folder, under its title. */
export interface ShellPlace {
  machineId: string;
  cwd?: string;
  title: string;
}

export interface FloatingState {
  shells: readonly FloatingShell[];
  /** The shell whose card shows, or null (all minimised). */
  shown: number | null;
  /** The last id given: never a gone card's id again (a shell still opening is held under its card's id: TerminalScreen `slot`). */
  last: number;
}

export type FloatingAction =
  | { type: 'open'; at: ShellPlace }
  | { type: 'show'; id: number }
  | { type: 'hide' }
  | { type: 'toggle'; at: ShellPlace | null }
  | { type: 'attach'; id: number; terminal: string }
  | { type: 'end'; id: number }
  /** The host's word that a shell ended (`terminal_exit`, `terminal_closed`) on a machine. */
  | { type: 'exited'; machineId: string; terminal: unknown };

export const NO_FLOATING: FloatingState = { shells: [], shown: null, last: 0 };

export function floatingTerminals(state: FloatingState, action: FloatingAction): FloatingState {
  switch (action.type) {
    case 'open': {
      const id = state.last + 1;
      const shell: FloatingShell = { id, machineId: action.at.machineId, cwd: action.at.cwd, terminal: null, title: action.at.title };
      return { shells: [...state.shells, shell], shown: id, last: id };
    }
    case 'show':
      return state.shown === action.id ? state : { ...state, shown: action.id };
    case 'hide':
      return state.shown === null ? state : { ...state, shown: null };
    case 'toggle': {
      if (state.shown !== null) return { ...state, shown: null };
      const { at } = action;
      const last = [...state.shells].reverse().find((s) => !at || samePlace(s, at));
      if (last) return { ...state, shown: last.id };
      return at ? floatingTerminals(state, { type: 'open', at }) : state;
    }
    case 'attach':
      return { ...state, shells: state.shells.map((s) => (s.id === action.id ? { ...s, terminal: action.terminal } : s)) };
    case 'end':
      return endAll(state, (s) => s.id === action.id);
    case 'exited':
      return endAll(state, (s) => s.machineId === action.machineId && s.terminal === action.terminal);
  }
}

type Place = Pick<ShellPlace, 'machineId' | 'cwd'>;

function samePlace(a: Place, b: Place): boolean {
  return a.machineId === b.machineId && normalizeFolder(a.cwd ?? '') === normalizeFolder(b.cwd ?? '');
}

function endAll(state: FloatingState, gone: (s: FloatingShell) => boolean): FloatingState {
  const ended = state.shells.filter(gone);
  if (!ended.length) return state;
  const shown = ended.some((s) => s.id === state.shown) ? null : state.shown;
  return { ...state, shells: state.shells.filter((s) => !gone(s)), shown };
}

export interface FloatingTerminalsInput {
  /** The window docks its sidebars (a wide window): only then does a card show. */
  docked: boolean;
  /** Where a new one opens; null when the shown tab has no live machine offering shells. */
  at: ShellPlace | null;
  source: MessageSource;
  /** The connected machines' ids, joined: the ended-shell listeners are made again as it changes (a reconnected client). */
  connected: string;
}

export interface FloatingTerminals {
  /** Every kept shell, the shown one included. */
  shells: readonly FloatingShell[];
  /** A card is meant to show (Back's terminal step; the docked handles are covered). */
  showing: boolean;
  /** The shown card's shell, on a wide window. */
  card: FloatingShell | null;
  /** The thumbnails, on a wide window. */
  minimised: readonly FloatingShell[];
  /** A new one where `at` says, shown; null without `at`. */
  open: (() => void) | null;
  show(id: number): void;
  hide(): void;
  toggle(): void;
  /** The card's shell got its id. */
  attach(id: number, terminal: string): void;
  end(id: number): void;
}

export function useFloatingTerminals({ docked, at, source, connected }: FloatingTerminalsInput): FloatingTerminals {
  const [state, dispatch] = useReducer(floatingTerminals, NO_FLOATING);
  // Narrowed to a phone's window: the shown card goes, its shell kept. Adjusted while rendering (React renders again at once).
  if (!docked && state.shown !== null) dispatch({ type: 'hide' });

  // The machines with a shell that has its id: their hosts say when one ends.
  const kept = state.shells
    .filter((s) => s.terminal)
    .map((s) => s.machineId)
    .filter((m, i, all) => all.indexOf(m) === i)
    .join('\n');
  useEffect(() => {
    if (!kept) return;
    const stops = kept.split('\n').flatMap((machineId) => {
      const client = source.client(machineId);
      if (!client) return [];
      return [
        client.subscribe((message) => {
          if (message.type !== 'terminal_exit' && message.type !== 'terminal_closed') return;
          dispatch({ type: 'exited', machineId, terminal: message.terminal });
        }),
      ];
    });
    return () => stops.forEach((stopListening) => stopListening());
  }, [kept, connected, source]);

  const show = useCallback((id: number) => dispatch({ type: 'show', id }), []);
  const hide = useCallback(() => dispatch({ type: 'hide' }), []);
  const attach = useCallback((id: number, terminal: string) => dispatch({ type: 'attach', id, terminal }), []);
  const end = useCallback((id: number) => dispatch({ type: 'end', id }), []);
  const card = docked ? (state.shells.find((s) => s.id === state.shown) ?? null) : null;
  return {
    shells: state.shells,
    showing: state.shown !== null,
    card,
    minimised: docked ? state.shells.filter((s) => s.id !== state.shown) : [],
    open: at ? () => dispatch({ type: 'open', at }) : null,
    show,
    hide,
    toggle: () => dispatch({ type: 'toggle', at }),
    attach,
    end,
  };
}
