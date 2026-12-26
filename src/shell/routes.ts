import type { SettingsPageId } from '../screens/settingsPages';

export type ScreenRoute =
  /** The machine's shells; a new one opens in `cwd` (`~` when none). */
  | { name: 'Terminals'; machineId: string; cwd?: string }
  /** A new shell in `cwd`, or `terminal` attached, `cwd` then only naming its folder. */
  | { name: 'Terminal'; machineId: string; terminal?: string; cwd?: string }
  | { name: 'Files'; machineId: string; path?: string }
  | { name: 'File'; machineId: string; path: string }
  | { name: 'Git'; machineId: string; cwd?: string }
  | { name: 'Bots'; machineId: string }
  | { name: 'Bot'; machineId: string; botId: string }
  | { name: 'Memory'; machineId: string; cwd?: string }
  | { name: 'SettingsPage'; page: SettingsPageId }
  /** Add a machine by scanning its QR code (src/discovery). */
  | { name: 'ScanMachine' }
  /** The Profiles editor (src/profiles) on a machine, through a session there (the shown tab's when given). */
  | { name: 'Profiles'; machineId?: string; sessionId?: string }
  /** Providers (src/providers): sign in on a machine through its `login_*` helper. */
  | { name: 'Providers'; machineId?: string };

export type OpenScreen = (route: ScreenRoute) => void;
