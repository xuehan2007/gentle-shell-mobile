import { useCallback, useState } from 'react';

import { draftKey } from '../conversation/drafts';
import { appDrafts } from '../conversation/ui/appDrafts';
import { useT } from '../i18n';
import type { RelayClient } from '../relay/client';
import { keyOf, type TabStore } from '../state/tabs';
import type { Overlays } from './overlays';
import { folderName, type WorkspaceData } from './sidebar';

export interface SessionHosts {
  client(machineId: string): Pick<RelayClient, 'host' | 'port' | 'open' | 'send'> | undefined;
}

export interface SessionOpeningInput {
  source: SessionHosts;
  tabs: TabStore;
  shown: boolean;
  overlays: Pick<Overlays, 'leave' | 'close' | 'replace'>;
  closeDrawer(): void;
}

export interface SessionOpening {
  form: { key: string; machineId?: string; cwd?: string } | null;
  error: string;
  info: string;
  open(machineId: string, sessionId: string, title: string, cwd?: string): void;
  compose(machineId?: string, cwd?: string): void;
  leaveForm(): void;
  started(machineId: string, sessionId: string, cwd: string, draft: string): void;
  startIn(machineId: string, cwd: string): Promise<void>;
  switchTo(workspace: WorkspaceData): void;
  end(key: string): void;
  say(info: string): void;
}

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function useSessionOpening({ source, tabs, shown, overlays, closeDrawer }: SessionOpeningInput): SessionOpening {
  const t = useT();
  const { leave, close, replace } = overlays;
  const [asked, setAsked] = useState<{ machineId?: string; cwd?: string; times: number }>({ times: 0 });
  const [composing, setComposing] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  // A tab shown ends the form: once no tab shows again, the home does (adjusted while rendering).
  if (shown && composing) setComposing(false);

  const open = useCallback(
    (machineId: string, sessionId: string, title: string, cwd?: string) =>
      leave(() => {
        setError('');
        setInfo('');
        tabs.open({ machineId, sessionId, title, cwd });
        closeDrawer();
        replace(null);
      }),
    [tabs, leave, replace, closeDrawer],
  );

  const compose = (machineId?: string, cwd?: string) =>
    leave(() => {
      const keepsForm = !machineId && composing && !shown;
      if (!keepsForm) setAsked((last) => ({ machineId, cwd, times: machineId ? last.times + 1 : last.times }));
      setComposing(true);
      tabs.activate(null);
      closeDrawer();
      replace(null);
    });

  return {
    form: composing && !shown ? { key: asked.machineId ? `${asked.machineId}:${asked.times}` : 'new', machineId: asked.machineId, cwd: asked.cwd } : null,
    error,
    info,
    open,
    compose,
    leaveForm: () => setComposing(false),
    started: (machineId, sessionId, cwd, draft) => {
      const client = source.client(machineId);
      if (draft && client) appDrafts().set(draftKey(`${client.host}:${client.port}`, sessionId), draft);
      open(machineId, sessionId, folderName(cwd), cwd);
    },
    startIn: async (machineId, cwd) => {
      close();
      const client = source.client(machineId);
      if (!client) return;
      try {
        const sessionId = await client.open(cwd);
        if (!sessionId) throw new Error(t('native.shell.open_no_session'));
        open(machineId, sessionId, folderName(cwd), cwd);
      } catch (e) {
        setError(t('native.shell.start_failed', { error: reason(e) }));
      }
    },
    switchTo: (w) => {
      const row = w.rows.find((r) => r.active) ?? w.rows.find((r) => r.tab) ?? w.rows[0];
      if (row) open(row.machineId, row.session.id, row.session.title, row.session.cwd);
      else compose(w.machineId, w.root);
    },
    // Asked from its own confirmation overlay: no Profiles editor is open then, so no guard to ask.
    end: (key) => {
      const tab = tabs.snapshot().tabs.find((x) => keyOf(x) === key);
      if (!tab) return replace(null);
      try {
        const client = source.client(tab.machineId);
        if (!client) throw new Error(t('native.shell.machine_gone'));
        client.send({ type: 'close', session: tab.sessionId });
      } catch (e) {
        return replace({ kind: 'end', key, error: reason(e) });
      }
      tabs.close(key);
      replace(null);
    },
    say: setInfo,
  };
}
