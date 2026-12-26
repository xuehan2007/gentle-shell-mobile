import { Component, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Keyboard, PanResponder, Platform, StyleSheet, useWindowDimensions, View, type KeyDownEvent } from 'react-native';
import Animated from 'react-native-reanimated';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { BrowserCard } from '../browser/BrowserCard';
import { BrowserTray } from '../browser/BrowserTray';
import { fetchProbe, type Probe } from '../browser/reach';
import type { BrowserStore } from '../browser/store';
import { useT, type TextKey } from '../i18n';
import { Home } from '../home/Home';
import { NewSessionScreen } from '../screens/NewSessionScreen';
import { SessionScreen } from '../screens/SessionScreen';
import { useFleet, useFleetSnapshot } from '../state/FleetContext';
import { keyOf } from '../state/tabs';
import { DemoContext, useTabs, useTabsSnapshot } from '../state/TabsContext';
import { appLayout, useLayoutPrefs, useWorkspaceNames, type LayoutStore } from '../state/layout';
import { appWorkspaces, RememberedContext, useRemembered, type WorkspaceStore } from '../state/workspaces';
import { formatAddress } from '../machines/address';
import { getPhoneNotifications } from '../notifications';
import { LeaveHostContext } from '../profiles/leaveHost';
import { colors } from '../theme';
import { current, useStyle } from '../theme/appearance';
import { useIdleRest } from '../theme/idle';
import type { SceneBackdropProps } from '../theme/SceneBackdrop';
import { Notice } from '../ui/common';
import { ConfirmSheet } from '../ui/ConfirmSheet';
import { RemoveMachineSheet, RenameMachineSheet } from '../ui/MachineSheets';
import { useShellBack } from './backStack';
import { barSwipe, Drawer } from './Drawer';
import { CompactSidebar } from './CompactSidebar';
import { Docked, ResizeHandle, ROW_GAP } from './Docked';
import { rightRoom, shellLayout } from './layout';
import { FilesSidebar } from './FilesSidebar';
import { sessionNotices, type NoticeItem } from './notices';
import { useFolderRead } from './folderRead';
import type { PaletteAction } from './palette';
import { runPaletteAction, runShortcut, type PaletteHost } from './paletteActions';
import { AddMachineSheet, EndSessionSheet, ShellMenuSheet, TabMenuSheet } from './ShellSheets';
import { useSidePanels } from './sidePanels';
import { PaletteSheet } from './PaletteSheet';
import type { OpenScreen, ScreenRoute } from './routes';
import { Sidebar } from './Sidebar';
import { activeTab, folderName, sessionMark, sessionTitle, sidebarWorkspaces, type MachineTool, type SessionRowData, type WorkspaceData } from './sidebar';
import { TabStrip, type StripTab } from './TabStrip';
import { TopBar } from './TopBar';
import { deletable, WorkspaceMenu } from './WorkspaceMenu';
import { LayoutMenu } from './LayoutMenu';
import { FloatingTerminalCard, TerminalThumbnails } from './FloatingTerminal';
import { useFloatingTerminals } from './floatingTerminals';
import { useBrowserCard } from './browserCard';
import { configPage, useOverlays } from './overlays';
import { useSceneFailures } from './sceneFailures';
import { useSessionOpening } from './sessionOpening';
import { KeyRouter, noteHardwareKey, useNativeKeys, type Shortcut } from './keys';
import { requestDictationToggle } from '../voice/shortcut';
import { WorkspaceNamesContext } from './workspaceNames';
import { NoticesSheet } from './NoticesSheet';
import { AgentsPanel, ConfigOverlay, ProvidersOverlay, SessionsOverlay, UsageOverlay } from './ShellOverlays';
import { MemoryView } from '../memory/ui/MemoryScreen';
import { StatsOverlay } from '../screens/StatsScreen';
import { SurgeLayer, useSurge, useSurgeShake } from './Surge';
import { appHydration, type HydrationClock } from '../hydration';
import { WaterReminderLayer } from '../hydration/WaterReminder';
import { ACTIVITY_BAR_WIDTH, ActivityBar, ActivityRail } from './ActivityRail';
import { EditProfilesContext } from './EditProfilesContext';
import { OpenVoiceModelsContext } from './VoiceModelsContext';
import { railSelected, railTools, type RailTool } from './rail';
import { themed, useTheme } from '../theme/store';

const CHROME = 44 + 44;
const THIN_CHROME = 36;

export interface ShellProps {
  onScreen: OpenScreen;
  isFocused?: () => boolean;
  layout?: LayoutStore;
  browser?: BrowserStore;
  probe?: Probe;
  hydration?: HydrationClock;
  workspaces?: WorkspaceStore;
}

export function Shell({ onScreen, isFocused, layout: layoutStore, browser: browserStore, probe = fetchProbe, hydration, workspaces: workspaceStore }: ShellProps) {
  useTheme();
  const t = useT();
  const insets = useContext(SafeAreaInsetsContext);
  const top = insets?.top ?? 0;
  const bottom = insets?.bottom ?? 0;
  const fleet = useFleet();
  const { machines } = useFleetSnapshot();
  const store = useTabs();
  const tabs = useTabsSnapshot();
  const [sidebars] = useState(() => layoutStore ?? appLayout());
  const prefs = useLayoutPrefs(sidebars);
  const names = useWorkspaceNames(sidebars);
  const [folders] = useState(() => workspaceStore ?? appWorkspaces());
  const remembered = useRemembered(folders);
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const overlays = useOverlays();
  const { overlay, open: setOverlay, close, openConfig, pageBack, replace: showOverlay, leave, switchTab, registerGuard } = overlays;
  const demo = useContext(DemoContext);
  const surge = useSurge();
  const shake = useSurgeShake(surge);
  const [water] = useState(() => hydration ?? appHydration());
  useEffect(() => {
    if (hydration) return;
    void water.start();
    return () => water.stop();
  }, [hydration, water]);

  const ids = machines.map((m) => m.machine.id).join(',');
  useEffect(() => store.prune(ids ? ids.split(',') : []), [store, ids]);
  useEffect(() => folders.prune(ids ? ids.split(',') : []), [folders, ids]);
  useEffect(() => {
    for (const view of machines) {
      const seen = view.sessions.map((s) => s.cwd ?? '');
      for (const tab of tabs.tabs) if (tab.machineId === view.machine.id) seen.push(view.sessions.find((s) => s.id === tab.sessionId)?.cwd ?? tab.cwd ?? '');
      folders.remember(view.machine.id, seen);
    }
  }, [machines, tabs, folders]);
  useEffect(() => {
    for (const tab of tabs.tabs) {
      const entry = machines.find((m) => m.machine.id === tab.machineId)?.sessions.find((s) => s.id === tab.sessionId);
      if (entry) store.update({ ...tab, title: entry.title.trim() || tab.title, cwd: entry.cwd ?? tab.cwd });
    }
  }, [machines, tabs, store]);

  const strip: StripTab[] = useMemo(
    () =>
      tabs.tabs.map((tab) => {
        const view = machines.find((m) => m.machine.id === tab.machineId);
        const entry = view?.sessions.find((s) => s.id === tab.sessionId);
        return { key: keyOf(tab), title: sessionTitle({ title: entry?.title.trim() || tab.title, cwd: entry?.cwd ?? tab.cwd }), mark: sessionMark(view?.state, entry) };
      }),
    // The untitled ones carry their words in the active language: a new language makes them again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tabs, machines, t],
  );
  const shown = activeTab(tabs);
  const shownView = shown ? machines.find((m) => m.machine.id === shown.machineId) : undefined;
  const shownCwd = shown ? (shownView?.sessions.find((s) => s.id === shown.sessionId)?.cwd ?? shown.cwd) : undefined;
  // The notices carry their words in the active language: a new language makes them again.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const notices = useMemo(() => sessionNotices(machines), [machines, t]);
  const elsewhere = useMemo(() => {
    const others = sidebarWorkspaces(machines, tabs, names, remembered).workspaces.filter((w) => !w.active);
    if (others.some((w) => w.activity.needsYou)) return 'needs' as const;
    if (others.some((w) => w.activity.working)) return 'working' as const;
    return null;
  }, [machines, tabs, names, remembered]);
  const shownLive = !!(shown && shownView?.state === 'connected' && fleet.client(shown.machineId));
  const liveIds = machines
    .filter((m) => m.state === 'connected')
    .map((m) => m.machine.id)
    .join(',');
  const backdrop = current.glass ? current.backdrop : null;
  const scenes = useSceneFailures();
  const working = !!shown && sessionMark(shownView?.state, shownView?.sessions.find((s) => s.id === shown.sessionId)) === 'working';
  const { idle, touched } = useIdleRest();
  const { sceneScale } = useStyle();
  const files = !!(shown && shownCwd && shownView?.state === 'connected' && (shownView.capabilities.files || shownView.capabilities.exec));

  const layout = shellLayout(windowWidth, prefs, shownLive);
  const docked = layout.left !== null;
  const panels = useSidePanels({ layout, prefs, store: sidebars, engram: shownView ? !!shownView.capabilities.engram : undefined });
  const { drawer, closeDrawer, closeAll, show: showSide } = panels;
  const sessions = useSessionOpening({ source: fleet, tabs: store, shown: !!shown, overlays, closeDrawer });
  const { open: openSession, compose: newSession, startIn } = sessions;
  const {
    browser,
    pages,
    page: shownPage,
    placement,
    floating: floatingCard,
    machine: pageMachine,
  } = useBrowserCard({ store: browserStore, source: fleet, machines, connected: liveIds, window: { width: windowWidth, height: windowHeight }, beside: (layout.left ?? 0) + (layout.right ?? 0) });
  const terminalMachine = shown && shownLive && shownView?.capabilities.terminalSessions ? shown.machineId : null;
  const floating = useFloatingTerminals({
    docked,
    at: terminalMachine
      ? { machineId: terminalMachine, cwd: shownCwd, title: shownCwd ? t('native.terminal.in', { folder: folderName(shownCwd) }) : (shownView?.machine.name ?? '') }
      : null,
    source: fleet,
    connected: liveIds,
  });

  const runBack = useShellBack(
    {
      isFocused,
      tabs,
      page: overlay?.kind === 'config' && overlay.pages.length > 1,
      overlay: !!overlay,
      terminal: floating.showing,
      card: floatingCard !== null,
      drawer: !!drawer,
      form: !!sessions.form,
    },
    {
      page: pageBack,
      overlay: () => leave(() => showOverlay(null)),
      terminal: floating.hide,
      card: () => browser.hide(floatingCard!),
      drawer: closeAll,
      activate: (key) => store.activate(key),
      home: sessions.leaveForm,
    },
  );
  const newHere = () => newSession(shown?.machineId, shownCwd);
  const openPage = () =>
    leave(() => {
      showOverlay(null);
      browser.newPage();
    });

  const toggleRight = panels.toggleRight;
  const onChip = () => (layout.left !== null ? setOverlay({ kind: 'workspaces' }) : panels.openDrawer('left'));
  const [deleting, setDeleting] = useState<string | null>(null);
  const deletingWorkspace = deleting ? sidebarWorkspaces(machines, tabs, names, remembered).workspaces.find((w) => w.key === deleting) : undefined;
  // One gone meanwhile (its machine removed, forgotten) asks no more, nor when it comes back (adjusted while rendering).
  if (deleting && !deletingWorkspace) setDeleting(null);
  /**
   * Its open tabs close (their sessions, gone from the machine's list, aren't ended) and the folder
   * is no longer remembered.
   */
  const deleteWorkspace = (w: WorkspaceData) => {
    setDeleting(null);
    if (!deletable(w, machines)) return;
    switchTab(() => {
      for (const r of w.rows) if (r.tab) store.close(r.key);
      folders.forget(w.machineId, w.root);
    });
  };

  const paletteFolder = useFolderRead(
    fleet,
    overlay?.kind === 'palette' && files && shown && shownCwd
      ? { machineId: shown.machineId, cwd: shownCwd, files: !!shownView?.capabilities.files, branches: !!shownView?.capabilities.exec }
      : null,
  );

  useEffect(() => getPhoneNotifications()?.routeTaps((target) => openSession(target.machineId, target.sessionId, target.title)), [openSession]);

  const openRoute = (route: ScreenRoute) => {
    const page = configPage(route);
    if (page) return setOverlay({ kind: 'config', pages: [page] });
    leave(() => {
      showOverlay(null);
      onScreen(route);
    });
  };
  const configLink = (route: ScreenRoute) => {
    const page = configPage(route);
    if (page && overlay?.kind === 'config') return setOverlay({ kind: 'config', pages: [...overlay.pages, page] });
    openRoute(route);
  };

  const openVoiceModels = () => {
    Keyboard.dismiss();
    openConfig({ kind: 'page', page: 'voice-models' });
  };

  const paletteHost: PaletteHost = {
    openSession,
    newSession,
    startIn: (machineId, cwd) => void startIn(machineId, cwd),
    openPage,
    openRoute,
    openConfig,
    setOverlay,
    switchTab,
    closeTab: (key) => store.close(key),
    focusMachine: panels.focusMachine,
    openRight: panels.openRight,
  };
  const run = (action: PaletteAction) => runPaletteAction(action, paletteHost);

  const onTool = (machineId: string, tool: MachineTool) => {
    closeDrawer();
    if (tool === 'terminal') onScreen({ name: 'Terminals', machineId, ...(shown?.machineId === machineId && shownCwd ? { cwd: shownCwd } : {}) });
    else if (tool === 'files') onScreen({ name: 'Files', machineId });
    else if (tool === 'git') onScreen({ name: 'Git', machineId });
    else if (tool === 'bots') onScreen({ name: 'Bots', machineId });
    else onScreen({ name: 'Memory', machineId });
  };

  // Asked from the tab's menu, an overlay of its own: no Profiles editor is open then, so it
  // changes the overlay directly.
  const dismiss = () => showOverlay(null);

  const tabFor = (key: string) => {
    const tab = tabs.tabs.find((t) => keyOf(t) === key);
    const item = strip.find((s) => s.key === key);
    const machine = machines.find((m) => m.machine.id === tab?.machineId)?.machine.name ?? 'its machine';
    return { tab, title: item?.title ?? tab?.title ?? '', machine };
  };

  const machineOf = (id: string) => machines.find((m) => m.machine.id === id);

  // A sideways swipe on the title bar opens a drawer: away from the screen's edges, where Android's
  // back gesture wins.
  const barPan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_, g) => Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
        onPanResponderRelease: (_, g) => {
          const side = barSwipe(g.dx, g.dy, shownLive);
          if (side) showSide(side);
        },
      }),
    [shownLive, showSide],
  );

  const rail = shownView ? railTools(shownView.capabilities) : [];
  const pickRail = (tool: RailTool) => {
    const target = tool.target;
    if (target.kind === 'panel') return panels.pick(target.panel);
    closeDrawer();
    if (target.kind === 'settings') return openConfig({ kind: 'list' });
    if (target.overlay !== 'profiles') return setOverlay({ kind: target.overlay });
    if (shown) openConfig({ kind: 'profiles', machineId: shown.machineId, sessionId: shown.sessionId });
  };
  const panel = panels.panel;
  const railPanel = panel ?? (shownView?.capabilities.files ? 'files' : 'changes');
  const railRow = docked ? null : <ActivityRail tools={rail} selected={railSelected(railPanel)} onPick={pickRail} />;
  const railShown = docked && shownLive && rail.length > 0;
  const rightShown = panels.rightShown;
  const pickBar = (tool: RailTool) => {
    if (tool.target.kind !== 'panel') return pickRail(tool);
    panels.openRight(tool.target.panel);
  };
  const botsMachine =
    shownLive && shown && shownView?.capabilities.botDefinitions
      ? shown.machineId
      : (machines.find((m) => m.state === 'connected' && m.capabilities.botDefinitions)?.machine.id ?? null);
  const covered = overlay !== null || drawer !== null || (docked && floating.showing);
  const openTerminal = terminalMachine
    ? () => {
        closeDrawer();
        onScreen(shownCwd ? { name: 'Terminal', machineId: terminalMachine, cwd: shownCwd } : { name: 'Terminals', machineId: terminalMachine });
      }
    : null;
  const shownWorkspace = shown ? sidebarWorkspaces(machines, tabs, names, remembered).workspaces.find((w) => w.active) : undefined;

  const keys = useRef<KeyRouter | null>(null);
  const onShortcut = (shortcut: Shortcut) =>
    runShortcut(
      shortcut,
      {
        tabs: tabs.tabs.map(keyOf),
        active: tabs.active,
        machineId: shown?.machineId,
        shownLive,
        cwd: shownCwd,
        docked,
        overlayOpen: !!overlay,
        drawerOpen: !!drawer,
        isFocused,
      },
      {
        ...paletteHost,
        activateTab: (key) => store.activate(key),
        closeOverlay: close,
        toggleSide: panels.toggle,
        closeAll,
        toggleFloating: floating.toggle,
        openTerminal: () => openTerminal?.(),
        dictate: requestDictationToggle,
      },
    );
  const onKeyDown = (e: KeyDownEvent) => {
    noteHardwareKey();
    keys.current ??= new KeyRouter(Platform.OS === 'ios' ? 'mac' : 'other');
    const shortcut = keys.current.press(e.nativeEvent);
    if (!shortcut) return;
    if (floating.card && shortcut.kind !== 'terminal') return;
    onShortcut(shortcut);
  };
  useNativeKeys(onKeyDown);

  const sidebarPanel = (inset: number, card = false) => (
    <Sidebar
      top={inset}
      docked={
        card
          ? {
              onTabMenu: (key) => setOverlay({ kind: 'tab', key }),
              onAgent: newHere,
              onTerminal: floating.open,
              bottom,
              tabs: prefs.tabs === 'vertical',
              onCompact: prefs.tabs === 'vertical' ? () => sidebars.setCompact(true) : null,
            }
          : undefined
      }
      focusMachine={panels.focused}
      onOpenSession={(row: SessionRowData) => openSession(row.machineId, row.session.id, row.session.title, row.session.cwd)}
      onCloseTab={(key) => store.close(key)}
      onNewSession={newSession}
      onNewIn={(machineId, cwd) => {
        closeDrawer();
        void startIn(machineId, cwd);
      }}
      onTerminalIn={(machineId, cwd) => {
        closeDrawer();
        onScreen({ name: 'Terminal', machineId, cwd });
      }}
      onWorkspaces={() => {
        closeDrawer();
        setOverlay({ kind: 'palette', category: 'workspaces' });
      }}
      onDeleteWorkspace={(w) => setDeleting(w.key)}
      onTool={onTool}
      onAddMachine={() => {
        closeDrawer();
        setOverlay({ kind: 'addMachine' });
      }}
      onRename={(machineId) => setOverlay({ kind: 'rename', machineId })}
      onRemove={(machineId) => setOverlay({ kind: 'remove', machineId })}
      onBot={(machineId, botId) => {
        closeDrawer();
        onScreen({ name: 'Bot', machineId, botId });
      }}
      onNewBot={(machineId) => {
        closeDrawer();
        onScreen({ name: 'Bots', machineId });
      }}
    />
  );
  const rightContent = (inset: number) =>
    shown && shownLive && railPanel === 'agents' ? (
      <View style={[styles.panel, docked && styles.clear, { paddingTop: inset }]}>
        {railRow}
        <AgentsPanel key={keyOf(shown)} relay={fleet.client(shown.machineId)!} session={shown.sessionId} />
      </View>
    ) : shown && shownLive && railPanel === 'memory' && shownView?.capabilities.engram ? (
      <View style={[styles.panel, docked && styles.clear, { paddingTop: inset }]}>
        {railRow}
        <View accessibilityLabel={t('palette.commands.memory')} style={styles.fill}>
          <MemoryView key={`${shown.machineId}:${shownCwd ?? ''}`} client={fleet.client(shown.machineId)!} cwd={shownCwd} />
        </View>
      </View>
    ) : shown && shownLive && !files ? (
      <View style={[styles.panel, docked && styles.clear, { paddingTop: inset }]}>{railRow}</View>
    ) : shown && shownCwd && shownView && fleet.client(shown.machineId) ? (
      <FilesSidebar
        rail={railRow}
        docked={docked}
        tab={panel && panel !== 'agents' && panel !== 'memory' ? panel : undefined}
        onTab={panels.pick}
        key={`${shown.machineId}:${shownCwd}`}
        top={inset}
        machineId={shown.machineId}
        machineName={shownView.machine.name}
        client={fleet.client(shown.machineId)!}
        capabilities={shownView.capabilities}
        cwd={shownCwd}
        onScreen={(route) => {
          closeDrawer();
          onScreen(route);
        }}
      />
    ) : null;

  const card = shownPage ? (
    <BrowserCard
      key={shownPage.id}
      page={shownPage}
      placement={placement}
      machine={pageMachine}
      probe={probe}
      onAddress={(url) => browser.address(shownPage.id, url)}
      onHide={() => browser.hide(shownPage.id)}
      onClose={() => browser.close(shownPage.id)}
      onDock={(docked) => browser.setDocked(docked)}
    />
  ) : null;

  const shownScreen = shown ? (
    <EditProfilesContext.Provider value={() => openConfig({ kind: 'profiles', machineId: shown.machineId, sessionId: shown.sessionId })}>
      <OpenVoiceModelsContext.Provider value={openVoiceModels}>
        <SessionScreen key={keyOf(shown)} machineId={shown.machineId} sessionId={shown.sessionId} title={shown.title} onBack={() => store.activate(null)} />
      </OpenVoiceModelsContext.Provider>
    </EditProfilesContext.Provider>
  ) : sessions.form ? (
    <NewSessionScreen
      key={sessions.form.key}
      machineId={sessions.form.machineId}
      cwd={sessions.form.cwd}
      onHome={sessions.leaveForm}
      onAddMachine={() => onScreen({ name: 'SettingsPage', page: 'remote-access' })}
      onOpened={sessions.started}
    />
  ) : (
    <Home
      onOpen={(s) => openSession(s.machineId, s.sessionId, s.title, s.cwd)}
      onAgent={() => newSession()}
      onTerminal={(machineId) => onScreen({ name: 'Terminal', machineId, cwd: '~' })}
      onAddMachine={() => setOverlay({ kind: 'addMachine' })}
      sidebar={!docked ? 'drawer' : layout.compact ? 'rail' : 'open'}
    />
  );
  const tabStrip = (
    <TabStrip
      tabs={strip}
      active={tabs.active}
      onShow={(key) => switchTab(() => store.activate(key))}
      onClose={(key) => switchTab(() => store.close(key))}
      onMenu={(key) => setOverlay({ kind: 'tab', key })}
      onNew={newHere}
    />
  );
  const errorNotice = (
    <>
      {sessions.error ? <Notice bad>{sessions.error}</Notice> : null}
      {sessions.info ? <Notice>{sessions.info}</Notice> : null}
    </>
  );

  return (
    <WorkspaceNamesContext.Provider value={names}>
    <RememberedContext.Provider value={remembered}>
    <Animated.View testID="shell" style={[styles.root, backdrop && { backgroundColor: colors.bg }, shake]} onTouchStart={touched} onKeyDown={onKeyDown}>
      {backdrop?.scene && !scenes.failed(backdrop.scene) ? (
        <BackdropGuard key={backdrop.scene} onFail={() => scenes.fail(backdrop.scene!)}>
          <LazyBackdrop
            scene={backdrop.scene}
            sky={backdrop.sky}
            veil={backdrop.veil}
            speed={backdrop.speed}
            cell={backdrop.cell}
            cellScale={sceneScale}
            working={working}
            idle={idle}
            onError={() => scenes.fail(backdrop.scene!)}
          />
        </BackdropGuard>
      ) : null}
      <TopBar
        docked={docked}
        swipeHandlers={barPan.panHandlers}
        top={top}
        name={shown ? (shownWorkspace?.name ?? (shownCwd ? folderName(shownCwd) : shownView?.machine.name ?? null)) : null}
        elsewhere={elsewhere}
        unread={notices.length}
        pages={pages.pages.length}
        onPages={() => setOverlay({ kind: 'pages' })}
        music={shownLive && shown ? (fleet.client(shown.machineId) ?? null) : null}
        musicMachine={shownView?.machine.name ?? null}
        files={shownLive && !railShown}
        menuOpen={docked ? overlay?.kind === 'workspaces' : undefined}
        filesShown={layout.right === null ? undefined : layout.right > 0}
        onChip={onChip}
        onFiles={toggleRight}
        onNotices={() => setOverlay({ kind: 'notices' })}
        onPalette={() => setOverlay({ kind: 'palette' })}
        onMenu={() => setOverlay({ kind: 'menu' })}
        host={docked && shownLive && shownView?.capabilities.host ? { tip: t('workspace.remote.host_tip', formatAddress(shownView.machine)) } : null}
        onHost={() => openConfig({ kind: 'page', page: 'remote-access' })}
        onLayout={docked && shown ? () => setOverlay({ kind: 'layout' }) : null}
        terminal={docked && (terminalMachine || floating.shells.length) ? { open: floating.shells.length > 0 } : null}
        onTerminal={floating.toggle}
      />
      {docked ? (
        <View testID="docked-row" style={styles.row}>
          {layout.left !== null && layout.compact ? (
            <Docked side="left" width={layout.left} label={t('native.shell.sidebar')}>
              <CompactSidebar
                onExpand={() => sidebars.setCompact(false)}
                onSwitch={sessions.switchTo}
                onOpen={(row) => switchTab(() => openSession(row.machineId, row.session.id, row.session.title, row.session.cwd))}
                onTabMenu={(key) => setOverlay({ kind: 'tab', key })}
                onNewIn={(machineId, cwd) => {
                  sessions.say('');
                  void startIn(machineId, cwd);
                }}
                onTerminalIn={(machineId, cwd) => {
                  sessions.say('');
                  onScreen({ name: 'Terminal', machineId, cwd });
                }}
                onNotice={sessions.say}
                onNewWorkspace={() => setOverlay({ kind: 'palette', category: 'workspaces' })}
                onDeleteWorkspace={(w) => setDeleting(w.key)}
              />
            </Docked>
          ) : layout.left !== null ? (
            <Docked side="left" width={panels.live.left ?? layout.left} label={t('native.shell.sidebar')}>
              {sidebarPanel(0, true)}
            </Docked>
          ) : null}
          <View testID="conversation-card" style={styles.card}>
            {prefs.tabs === 'horizontal' ? tabStrip : null}
            {errorNotice}
            <View testID="shell-content" style={styles.content}>
              {shownScreen}
            </View>
            {floating.minimised.length ? <TerminalThumbnails shells={floating.minimised} onShow={floating.show} /> : null}
            {floating.card ? (
              <FloatingTerminalCard
                key={floating.card.id}
                shell={floating.card}
                onHide={floating.hide}
                onTerminal={(terminal) => floating.attach(floating.card!.id, terminal)}
                onEnded={() => floating.end(floating.card!.id)}
              />
            ) : null}
          </View>
          {card && placement.kind === 'docked' ? (
            <View testID="browser-docked" style={[styles.dock, { width: placement.width }]}>
              {card}
            </View>
          ) : null}
          {layout.right ? (
            <Docked side="right" width={panels.live.right ?? layout.right} label={t('native.shell.files_sidebar')}>
              {rightContent(0)}
            </Docked>
          ) : null}
          {railShown ? <ActivityBar tools={rail} selected={railSelected(railPanel)} panelShown={rightShown} onTogglePanel={toggleRight} onPick={pickBar} /> : null}
          {/* The handles last, over the cards beside them and under everything drawn after the row. */}
          {layout.left && !layout.compact ? (
            <ResizeHandle
              side="left"
              width={panels.live.left ?? layout.left}
              edge={ROW_GAP}
              label={t('native.shell.resize_sidebar')}
              resize={{ window: windowWidth, room: windowWidth, onWidth: (w) => sidebars.setLeftWidth(w) }}
              onLive={panels.onLive.left}
              covered={covered}
            />
          ) : null}
          {layout.right ? (
            <ResizeHandle
              side="right"
              width={panels.live.right ?? layout.right}
              edge={ROW_GAP + (railShown ? ACTIVITY_BAR_WIDTH + ROW_GAP : 0)}
              label={t('native.shell.resize_files')}
              resize={{ window: windowWidth, room: rightRoom(windowWidth, layout.left ?? 0), onWidth: (w) => sidebars.setRightWidth(w) }}
              onLive={panels.onLive.right}
              covered={covered}
            />
          ) : null}
        </View>
      ) : (
        <>
          {tabStrip}
          {errorNotice}
          <View style={styles.body}>
            <View testID="shell-content" style={styles.content}>
              {shownScreen}
            </View>
          </View>
        </>
      )}
      {card && placement.kind === 'sheet' ? (
        <View testID="browser-sheet" style={[styles.sheet, { top: top + CHROME + 6, bottom: bottom + 6 }]}>
          {card}
        </View>
      ) : null}
      {card && placement.kind === 'floating' ? (
        <View testID="browser-floating" style={[styles.floating, { bottom: bottom + 16, width: placement.width, height: placement.height }]}>
          {card}
        </View>
      ) : null}

      {layout.left === null ? (
        <Drawer
          side="left"
          open={drawer === 'left'}
          onOpen={() => panels.openDrawer('left')}
          onClose={closeAll}
          label={t('native.shell.sidebar')}
          top={top + CHROME}
        >
          {sidebarPanel(top)}
        </Drawer>
      ) : null}
      {layout.right === null ? (
        <Drawer
          side="right"
          open={drawer === 'right'}
          onOpen={() => panels.openDrawer('right')}
          onClose={closeDrawer}
          label={t('native.shell.files_sidebar')}
          top={top + (docked ? THIN_CHROME : CHROME)}
          enabled={shownLive}
        >
          {rightContent(top)}
        </Drawer>
      ) : null}

      {overlay?.kind === 'pages' ? (
        <BrowserTray
          pages={pages.pages}
          onNewPage={openPage}
          onOpen={(id) => {
            browser.show(id);
            close();
          }}
          onShow={(id) => browser.show(id)}
          onHide={(id) => browser.hide(id)}
          onHideAll={() => browser.hideAll()}
          onCloseTray={close}
          onClosePage={(id) => browser.close(id)}
        />
      ) : null}
      {overlay?.kind === 'palette' ? (
        <PaletteSheet top={top} bottom={bottom} folder={paletteFolder} category={overlay.category} onRun={run} onRename={(key, name) => sidebars.renameWorkspace(key, name)} onClose={close} />
      ) : null}
      {overlay?.kind === 'layout' && shown ? (
        <LayoutMenu
          top={top}
          title={tabFor(keyOf(shown)).title}
          onAgent={newHere}
          onTerminal={floating.open}
          onCloseTab={() => switchTab(() => store.close(keyOf(shown)))}
          onClose={close}
        />
      ) : null}
      {overlay?.kind === 'workspaces' ? (
        <WorkspaceMenu
          top={top}
          workspaces={sidebarWorkspaces(machines, tabs, names, remembered).workspaces}
          machines={machines}
          shown={shown ? { machineId: shown.machineId, sessionId: shown.sessionId } : null}
          botsMachine={botsMachine}
          tabs={prefs.tabs}
          compact={!prefs.left}
          onWorkspace={sessions.switchTo}
          onDelete={(w) => setDeleting(w.key)}
          onSearch={() => setOverlay({ kind: 'palette', category: 'workspaces' })}
          onBots={(machineId) => onScreen({ name: 'Bots', machineId })}
          onMachine={(machineId) => run({ kind: 'machine', machineId })}
          onSession={openSession}
          onNewSession={(machineId) => newSession(machineId)}
          onAddMachine={() => setOverlay({ kind: 'addMachine' })}
          onTabs={(next) => sidebars.setTabs(next)}
          onCompact={() => sidebars.setCompact(prefs.left)}
          onClose={close}
        />
      ) : null}
      {overlay?.kind === 'sessions' && shown && shownCwd && shownView && fleet.client(shown.machineId) ? (
        <SessionsOverlay
          key={keyOf(shown)}
          relay={fleet.client(shown.machineId)!}
          session={shown.sessionId}
          cwd={shownCwd}
          machine={shownView.machine.name}
          top={top}
          bottom={bottom}
          onClose={close}
        />
      ) : null}
      {overlay?.kind === 'usage' ? (
        shown && shownLive ? (
          <UsageOverlay key={keyOf(shown)} relay={fleet.client(shown.machineId)!} session={shown.sessionId} top={top} bottom={bottom} onClose={close} />
        ) : (
          <StatsOverlay top={top} bottom={bottom} onClose={close} />
        )
      ) : null}
      {overlay?.kind === 'providers' ? <ProvidersOverlay machineId={shownLive && shown ? shown.machineId : undefined} top={top} bottom={bottom} onClose={close} /> : null}
      {overlay?.kind === 'config' ? (
        <LeaveHostContext.Provider value={registerGuard}>
          <ConfigOverlay pages={overlay.pages} demo={demo} top={top} bottom={bottom} onClose={close} onBack={runBack} onLink={configLink} />
        </LeaveHostContext.Provider>
      ) : null}
      {overlay?.kind === 'notices' ? (
        <NoticesSheet items={notices} onClose={close} onOpen={(n: NoticeItem) => openSession(n.machineId, n.session.id, n.session.title, n.session.cwd)} />
      ) : null}
      {overlay?.kind === 'menu' ? (
        <ShellMenuSheet
          onSessions={shownLive && shownCwd ? () => setOverlay({ kind: 'sessions' }) : undefined}
          onProfiles={shownLive && shown ? () => openConfig({ kind: 'profiles', machineId: shown.machineId, sessionId: shown.sessionId }) : undefined}
          onProviders={() => setOverlay({ kind: 'providers' })}
          onSettings={() => openConfig({ kind: 'list' })}
          onUsage={() => setOverlay({ kind: 'usage' })}
          onOpenPage={openPage}
          onAbout={() => openConfig({ kind: 'page', page: 'about' })}
          onClose={close}
        />
      ) : null}
      {overlay?.kind === 'addMachine' ? (
        <AddMachineSheet onScan={() => (close(), onScreen({ name: 'ScanMachine' }))} onAddress={() => (close(), onScreen({ name: 'SettingsPage', page: 'remote-access' }))} onClose={close} />
      ) : null}
      {overlay?.kind === 'tab' ? (
        (() => {
          const key = overlay.key;
          const { title, machine } = tabFor(key);
          return (
            <TabMenuSheet
              title={title}
              machine={machine}
              onLeave={() => (store.close(key), dismiss())}
              onCloseOthers={() => (store.closeOthers(key), dismiss())}
              onEnd={() => showOverlay({ kind: 'end', key })}
              onClose={dismiss}
            />
          );
        })()
      ) : null}
      {overlay?.kind === 'end' ? (
        (() => {
          const { title, machine } = tabFor(overlay.key);
          return <EndSessionSheet title={title} machine={machine} error={overlay.error} onConfirm={() => sessions.end(overlay.key)} onCancel={dismiss} />;
        })()
      ) : null}
      {overlay?.kind === 'rename' && machineOf(overlay.machineId) ? <RenameMachineSheet machine={machineOf(overlay.machineId)!.machine} onClose={close} /> : null}
      {overlay?.kind === 'remove' && machineOf(overlay.machineId) ? (
        <RemoveMachineSheet machine={machineOf(overlay.machineId)!.machine} via={machineOf(overlay.machineId)!.via} onClose={close} />
      ) : null}
      {deletingWorkspace ? (
        (() => {
          const w = deletingWorkspace;
          const open = w.rows.filter((r) => r.tab).length;
          const closes = open ? `${t(`native.workspace.delete.tabs.${open === 1 ? 'one' : 'other'}` as TextKey, { n: open })} ` : '';
          return (
            <ConfirmSheet
              title={t('native.workspace.delete.title' as TextKey, w.name)}
              body={closes + t('native.workspace.delete.body' as TextKey, { machine: w.machineName })}
              confirm={t('workspace.menu.delete' as TextKey)}
              onConfirm={() => deleteWorkspace(w)}
              onCancel={() => setDeleting(null)}
            />
          );
        })()
      ) : null}
      <SurgeLayer surge={surge} />
      <WaterReminderLayer clock={water} />
    </Animated.View>
    </RememberedContext.Provider>
    </WorkspaceNamesContext.Provider>
  );
}

/** Whatever the backdrop throws (its WebView module missing, a render error) ends it, never the shell. */
class BackdropGuard extends Component<{ onFail(): void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onFail();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function LazyBackdrop(props: SceneBackdropProps) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { SceneBackdrop } = require('../theme/SceneBackdrop') as typeof import('../theme/SceneBackdrop');
  return <SceneBackdrop {...props} />;
}

const styles = themed(() => StyleSheet.create({
  // Under a backdrop the root is the theme's own background, opaque (a phone has no desktop behind its window).
  root: { flex: 1, backgroundColor: colors.panel },
  body: { flex: 1, flexDirection: 'row' },
  content: { flex: 1 },
  panel: { flex: 1, backgroundColor: colors.panel },
  fill: { flex: 1 },
  dock: {},
  row: { flex: 1, flexDirection: 'row', paddingHorizontal: ROW_GAP, paddingBottom: ROW_GAP, gap: ROW_GAP, backgroundColor: colors.window },
  card: { flex: 1, minWidth: 0, borderRadius: 12, backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.panelEdge, overflow: 'hidden' },
  clear: { backgroundColor: 'transparent' },
  sheet: { position: 'absolute', left: 6, right: 6 },
  floating: { position: 'absolute', right: 16 },
}));
