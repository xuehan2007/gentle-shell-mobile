# Gentle Shell app

The phone and tablet client for `gentle-shell-server`: Expo SDK 58, React
Native 0.88 (New Architecture, the only one since RN 0.82), TypeScript, for
Android and iOS ([iOS build below](#build-the-ios-app-on-a-mac)). The app is
named "Gentle Shell"; its package and bundle id are `com.gentlemobile.app`.
The repository root is this app; build steps in short:
[`development.md`](development.md).

## Run the checks

```sh
pnpm install
pnpm test                 # Jest (jest-expo)
pnpm typecheck            # types (tsc --noEmit)
pnpm lint                 # ESLint 9, eslint-config-expo (expo lint)
npx expo-doctor           # Expo project health
pnpm exec expo export --platform android   # JS bundle into dist/ (git-ignored)
```

`pnpm start` runs the dev server for Expo Go, which runs the app on the demo
relay only (Expo Go cannot load the native module).

## Build the Android app with the native relay

The real transport is `modules/gentle-shell-mobile-relay/rust/ffi` (Rust),
linked as the local Turbo Module `modules/gentle-shell-mobile-relay`. One
command builds everything from a clean checkout:

```sh
scripts/android-debug.sh
# APK: android/app/build/outputs/apk/debug/app-debug.apk
```

It needs mise (it pins Rust), pnpm, the Android SDK in `$ANDROID_HOME`
(default `~/Android/Sdk`) with NDK 27.1.12297006, and a JDK Gradle 9.4
accepts for its daemon (17 or 21). Step by step, it:

1. adds the Rust targets `aarch64-linux-android` and `x86_64-linux-android`,
   and installs `cargo-ndk` into the repository's `.tools/` (git-ignored) if
   missing;
2. `pnpm install` (the module is a workspace package, `workspace:*`, so it is
   symlinked into `node_modules` where autolinking finds it);
3. `scripts/rust-android.sh` (`pnpm rust:android`): in
   `modules/gentle-shell-mobile-relay`, `pnpm ubrn:android`
   (`ubrn build android --and-generate`, uniffi-bindgen-react-native
   0.31.0-8): `cargo ndk` builds `libgentle_shell_mobile.a` for arm64-v8a and
   x86_64 into `android/src/main/jniLibs/`, then the bindings and the Turbo
   Module glue are generated from it;
4. `expo prebuild --platform android` makes `android/` (git-ignored);
5. `./gradlew assembleDebug -PreactNativeArchitectures=arm64-v8a,x86_64`:
   CMake links the Rust library statically into the module's
   `libgentle-shell-mobile-relay.so`, one per ABI. The ABI list matters: the Rust
   library is not built for armeabi-v7a or x86.

Then run it with the dev client (expo-dev-client) against Metro:

```sh
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb reverse tcp:8081 tcp:8081        # a USB device reaches Metro on your computer
pnpm exec expo start --dev-client   # then open Gentle Shell on the device
```

(`pnpm android` builds the Rust module, then `expo run:android` builds and
installs in one step for the connected device's ABI.)

### What is committed and what is generated

`ubrn` writes, from the Rust library, `src/index.tsx`,
`src/NativeGentleShellMobileRelay.ts`, `src/generated/*.ts`, `cpp/` and the
Android glue (`android/build.gradle`, `CMakeLists.txt`, `cpp-adapter.cpp`,
the manifest and the Kotlin module and package). These are committed: they
come out byte for byte the same on every run, the app's type check and
Metro need the TypeScript without a Rust or NDK toolchain, and a change to
the Rust API then shows up as a reviewable diff. Run `pnpm rust:android`
after changing the exported Rust API and commit the result. Hand-written
next to them: `package.json`, `ubrn.config.yaml`, `proguard-rules.pro` and
`src/main/AndroidManifestNew.xml` (the generated `build.gradle` points at
both but `ubrn` does not write them). Git-ignored: the Rust libraries
(`android/src/main/jniLibs/`), the module's `android/build/` and
`android/.cxx/`, and the app's `android/`.

## Build the iOS app on a Mac

Runs on the iOS simulator and on devices with an Xcode signing team
([`docs/development.md`](development.md#build-the-ios-app)).
`expo prebuild` names the workspace and scheme after the app; since the
rename to "Gentle Shell" they are `GentleShell` (check with
`ls ios/*.xcworkspace`).

Prerequisites:

- Xcode with the iOS simulator platform, and its command line tools;
- CocoaPods (`pod`);
- Node and pnpm (install pnpm yourself; it switches to the version in
  `package.json`'s `packageManager`);
- mise, for Rust 1.100.1 with the iOS targets `aarch64-apple-ios` (devices),
  `aarch64-apple-ios-sim` and `x86_64-apple-ios` (the simulator). The
  repository's `mise.toml` lists them with the Android ones, and mise adds
  them when it installs that toolchain; on a toolchain installed before,
  add them with `mise exec -- rustup target add aarch64-apple-ios
  aarch64-apple-ios-sim x86_64-apple-ios`.

From the repository root:

```sh
mise trust && mise install      # once: Rust with its targets, and Node
pnpm install
pnpm rust:ios                   # Rust for the three iOS targets, then the bindings
npx expo prebuild --platform ios
(cd ios && LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 pod install)
xcodebuild -workspace ios/GentleShell.xcworkspace -scheme GentleShell \
  -configuration Release -sdk iphonesimulator \
  -destination 'platform=iOS Simulator,name=iPhone 16 Pro' \
  -derivedDataPath ios/build build
xcrun simctl boot 'iPhone 16 Pro'   # if no simulator is booted
xcrun simctl install booted ios/build/Build/Products/Release-iphonesimulator/GentleShell.app
xcrun simctl launch booted com.gentlemobile.app
```

- `pnpm rust:ios` runs the module's `pnpm ubrn:ios`, `ubrn build ios
  --config ubrn.config.yaml --release --and-generate`: cargo builds
  `rust/ffi` in release for the targets in `ubrn.config.yaml`'s `ios:`
  block, joins them into `GentleShellMobileRelayFramework.xcframework`
  (git-ignored), and generates the bindings and the iOS Turbo Module glue.
  Committed from it: `GentleShellMobileRelay.podspec` and
  `ios/GentleShellMobileRelay.{h,mm}` (they only bridge `installRustCrate` and `cleanupRustCrate`). The TypeScript
  bindings come out the same as Android's; the C++ ones differ only in
  formatting, so keep the committed `cpp/generated`.
- CocoaPods needs `homepage` and `author` in the module's `package.json`
  (the podspec reads them).
- `expo prebuild` makes `ios/` (git-ignored). The config keeps remote
  push out (no `aps-environment`), and the photo library and camera texts
  are the app's own. expo-dev-client adds a local network text and the
  `_expo._tcp` Bonjour entry for finding Metro; its own build phase
  removes both from Release builds, as long as `app.json` does not set
  `NSLocalNetworkUsageDescription` itself.
- On Xcode 27 the simulator's window is DeviceHub.app, inside Xcode
  (`Xcode.app/Contents/Applications/`), not Simulator.app.
- A link to try adding a machine, with the app in front:
  `xcrun simctl openurl booted 'gentlemobile://add?address=tailscale%3A%2F%2F<host>%3A47471'`
  (a bare Tailscale IP such as `100.x.y.z:47471` works too). The app asks
  before adding; any address that is not a tailnet one is ignored.

## Layout

- `modules/gentle-shell-mobile-relay/`: the native bridge as a Turbo Module
  (see above). Its API: `connectTailnet(host, port, listener)` returns a
  `RelayConnection` (`send(json)`, throws a `RelayError`; `close()`); the
  listener hears `onConnected(helloJson)`, `onMessage(messageJson)`,
  `onClosed(reason)`.
- The other local Expo modules, autolinked from `modules/` and loaded
  through `modules/optionalNative.ts` (`loadOptionalNative`: null in Jest,
  Expo Go and builds without them): `gentle-app-icon` (the theme's app
  icon and Android splash), `gentle-keys` (hardware-keyboard chords),
  `gentle-unifiedpush` (Android: UnifiedPush, Web Push decryption, the
  live updates and their actions), `gentle-widget` (Android home-screen
  widget), `gentle-recorder` (dictation's microphone and the voice models'
  folder) and `gentle-live-activity` (iOS Live Activity; see its README).
- `plugins/`: config plugins: `withoutRemotePush`, `withCleartextPages`,
  `withAppIcons`, `withLiveActivity` (only with `GENTLE_LIVE_ACTIVITY=1`).
- `src/shell/`: the frame (`Shell.tsx`): title bar, tab strip, drawers,
  palette (`palette.ts`, `PaletteSheet.tsx`), notices, Back (`back.ts`);
  on wide windows (`layout.ts`) the docked sidebars (`Docked.tsx`), the
  compact sidebar rail (`CompactSidebar.tsx`), the activity rail
  (`ActivityRail.tsx`), the layout, workspace and sidebar menus, the
  floating terminal card (`FloatingTerminal.tsx`) and the hardware-keyboard
  shortcuts (`keys.ts`).
- `src/home/`: what the shell shows with no tab open: search, workspaces
  with their recent sessions, Agent and Terminal.
- `src/ui/`: shared parts: `SheetHost.tsx` (every `BottomSheet` drawn at
  the app root, full width, above drawers, newest on top),
  `keyboard.ts` (`useKeyboardLift`: how much of a view the soft keyboard
  covers), `SandboxedHtml.tsx`, confirmations, sliders.
- `src/voice/`: dictation with a downloaded voice model (text into the
  draft, never sent by itself; Ctrl+Shift+Space / ⌃⇧Space): `models/`
  (the catalogue, the recommendation, the store) and `local/`
  (recording, transcription, the loaded model). See "Voice models" below.
- `src/notifications/`: local notifications and ntfy (see
  "Notifications"), UnifiedPush (`push/`), the Android live updates
  (`live/`) and their answers (`answers.ts`).
- `src/liveActivity/`: the iOS Live Activity driver and its words.
- `src/browser/`, `src/music/`, `src/hydration/`: the in-app browser, the
  machine's music player as a remote control, the water reminder.
- `src/relay/transport.ts`: the TypeScript side of the native bridge,
  exactly as [the bridge contract](architecture.md#the-bridge-contract)
  defines it.
- `src/relay/client.ts`: `RelayClient`, one per machine over one
  `RelayTransport` connection: connection state (`connecting | connected |
  unreachable | refused | closed`), request ids and answer matching (`list` →
  `sessions`, `open` → `opened`, `browse` → `folder`, `request` →
  `response` and `desktop` → `response` by `id`, `attach` →
  `snapshot` and `detach` → `detached` by `session`, `error` by `id` or
  `session`), `subscribe` for what the host sends on its own, request
  timeouts, and reconnects as the desktop keeps a machine connected
  (`features/remote/machines.rs` `RETRY`, `follow`, `serve`): every 5 s, for
  as long as it runs; a failed dial shows `unreachable`, a connection that
  ended shows `connecting` while it is tried again. Time comes from an
  injectable `Clock`.
- `src/relay/protocol.ts`: the relay message shapes the app reads (from
  `crates/pi-rpc/src/remote/relay.rs`).
- `src/machines/`: address parsing (`tailscale://host`, `ts://host`, `host`,
  `host:port`, default port 47471), the persisted machine list
  (`MachineStore`, add/rename/remove, saved in AsyncStorage), and `Fleet`, one
  relay client per machine with its connection state and last sessions.
- `src/inbox/grouping.ts`: helpers the screens share: a session's status
  words as the desktop reads them (`remote_machines.rs` `session_status`:
  "working", "waiting for you", "stopped", "restored", "asleep", "last seen
  4:12 p.m."), its title, its folder's name, "5m ago".
- `src/theme/`: the colors (the desktop's palette roles), type, spacing,
  radii and motion tokens, the seven bundled themes and the animated
  examples (`themes/`), the theme's backdrop and the appearance the person
  chose (see "Themes" below).
- `src/conversation/`: a session's conversation: the transcript model and
  `ConversationSession` (pure TypeScript), and the screen in `ui/`
  (transcript, composer, questions, folder picker); see its README.
- `src/markdown/`: markdown as a parser and React Native components drawn in
  the desktop's prose style (the parser began as a port of the server's
  `rich.js` and is not yet checked rule by rule against the desktop's
  `crates/core/src/markdown`; see "Differences from the desktop").
- `src/relay/desktop.ts`: the Gentle Desktop channel's payload and widget
  answer shapes (`gentle-shell.desktop-rpc/v1`, widget `gentle-desktop-rpc`).
- `src/controls/`: the session controls around the conversation: the
  composer's controls (model, effort, context, profile, subagents, jobs,
  changes) and the islands they open, the plan island (the latest `todo`),
  the `/` commands menu, the unified diff view, and Usage & stats' readers
  and chart. `controls.ts` holds the reads and commands; see "Session
  controls" below.
- `src/relay/client.ts` also carries the remote tools: typed methods for
  `terminal_*`, `exec`, `fs_list`/`fs_read`, `engram`, `bot_*` and
  `machines`, each answered by id (`machines` by type) and refused
  (`RelayRequestError` kind `unsupported`, nothing sent) when the
  connection's `hello` doesn't offer it; `client.capabilities` reads the
  flags (`src/relay/capabilities.ts`; only an explicit `true` counts). Answer
  shapes and parsers: `src/relay/tools.ts`; base64 and UTF-8:
  `src/relay/bytes.ts`.
- `src/terminal/`: the terminal. Pure TypeScript does the work
  (`session.ts` open/attach/re-attach on reconnect and a local replay for a
  new screen; `output.ts` base64 chunks to text, a character split across
  chunks held; `input.ts` input encoding, the latching Ctrl and the
  accessory keys; `resize.ts` the 150 ms resize debounce; `pageChannel.ts`
  the queue to the page; `registry.ts` keeps following a shell after its
  screen closes, since the host lets one connection control it). The page
  (`page.ts`) is a thin xterm.js shell in `react-native-webview`, bundled
  from `assets/terminal/` (see its README; no CDN). Screens in `ui/`: the
  full-screen terminal's strip names "<folder> · <machine>" once attached
  (`~` for the home folder), its status otherwise; the Terminals list's
  "New terminal in <folder>" opens in the shown session's folder when that
  session is on the same machine, else in `~`, and a listed shell is only
  ever attached.
- `src/files/`: read-only files: `view.ts` (the viewer's guards: binary,
  empty, a read cut at 512 KiB, 5,000 lines), the browser and the viewer
  (markdown through `src/markdown`).
- `src/git/`: Git over `exec`, read-only: `commands.ts` (argv arrays, git
  only, never a shell), `parse.ts` (porcelain v1 `-z`, branches, log,
  relative dates), `repo.ts`, and the Changes / Branches / History screen
  (diffs in `src/controls/DiffView`).
- `src/bots/`: private bots as the desktop app has them
  (`crates/app/src/features/bots`): the list per machine, New bot (name,
  folder from the recent ones or the conversation's folder picker, what it
  is for), assignments newest first with the desktop's states, the
  composer, replies, scheduled work, Delete bot… with a confirmation.
- `src/memory/`: a machine's Engram, read-only, as the desktop's Memory
  reads it (project, recent 60 at a time, search 40, one observation,
  projects).
- `src/machines/importHost.ts` and `MachineStore.syncFromHost`: a host's
  machines. When a machine's `hello` says `host: true`, the fleet asks
  `machines` on every connect and follows the `machines` the host sends on
  a change; the entries this phone can reach over the tailnet
  (`tailscale://`, or a paired machine at a tailnet address or `*.ts.net`
  name, on port 47471) join the list marked `via` that host ("via <host>"
  on the row), renamed and removed as the host's list changes. A machine
  added by hand at the same address wins and is never duplicated or
  changed; SSH and other paired entries are listed under the host as "Not
  reachable from this phone" with why; removing the host removes its
  machines.
- Entry points: a connected machine in the left drawer's Machines offers
  Terminal, Files, Git, Bots and Memory as its server advertises them; the
  right drawer's header opens Terminal, Git and Memory in the shown
  session's folder.
- `src/discovery/`: adding a machine without typing (see its
  README). `AddMachineScanner.tsx` is the `ScanMachine` stack screen: the
  scanner, and a confirmed address added through the fleet's store
  (`MachineStore.add`); an address already in the list shows the store's
  message ("<name> already uses host:port") and the scanner stays open.
  "Scan a QR code" sits next to Add in Remote access, in the drawer's
  "Add a machine" sheet (with "Enter an address") and in the palette's
  Commands. `DeepLinkAdd.tsx` (mounted in `AppRoot`) takes
  `gentlemobile://add?address=…` at startup (`Linking.getInitialURL`)
  and while running (`url` events) through `machineFromDeepLink`, and
  always asks first ("Add <host>?" with the full address); anything else
  is ignored without a word.
- `src/settings/`: Settings pages read from a machine's Gentle Shell over
  the Desktop channel (see "Settings" below): `MachineDesktop.tsx` (which
  machine, as Usage & stats picks it), `desktopConfig.ts` (`get_config` /
  `set_config` as desktop_rpc.rs checks them), `shellStatus.ts`,
  `auth.ts`, the sections and `parts.tsx` (switch, choice, note).
- `src/profiles/`: the Profiles editor (see "Profiles" below).
- `src/providers/`: Providers, signing in on a machine (see "Providers"
  below).
- `src/i18n/`: the interface in English and Spanish (see "Languages"
  below and the folder's README).

## Structure: the desktop's window on a phone

The frame was rebuilt after the desktop app (`crates/app/src/features/
workspace` at desktop commit `d67fc27`, the design measurement point; the `pi-rpc` pin, which sets the protocol, is `8cb2aa0`; `docs/design/desktop-look.md`,
"Navigation"). There is no
bottom tab bar.

- `src/shell/Shell.tsx`, the root screen, top to bottom:
  - `TopBar.tsx`, the title bar (view.rs 92-205): the workspace chip (the
    shown session's folder, a dot when agents in other folders need you or
    work, a chevron) opens the left drawer; then the Files sidebar button,
    the notices bell with its petal count, the palette and a menu
    (Sessions, Profiles, Providers, Settings, Usage & stats, About).
  - `TabStrip.tsx`, the session tabs (view.rs 206-510): one per open
    session, scrolling sideways, each with its state mark (`StateMark.tsx`:
    the pulsing dot and the orbit while it works, an amber dot when it
    needs you, a red one when it failed, a moon when its machine isn't
    connected, the agent's ❀ otherwise) and a close X; "+" is the new tab.
    A long press offers "Leave running in background", "Close other tabs"
    and "End it on <machine>" (sends the relay's `close` after a
    confirmation). Closing a tab never ends its agent.
  - The shown tab: the session's conversation (`src/screens/
    SessionScreen.tsx`), or the new tab (`src/screens/NewSessionScreen.tsx`:
    the title on one line, the machine, a first message that waits in the
    new session's composer, the folder). Asked for beside a shown session
    ("+", Agent at the wide sidebar's foot, New agent tab) it starts on
    that session's machine and folder, and for a remembered workspace with
    no sessions in its folder; a folder that can't be read, another machine
    picked, a machine's own "+" and the home start at `~`.
  - `Drawer.tsx`: both drawers open by a swipe in from the screen's edge
    or a sideways swipe on the title bar (rightward: the left drawer,
    leftward: the right one; away from Android's edge back gesture), and
    close by a swipe back, a tap on the scrim or Back (core PanResponder
    and Reanimated; no gesture library).
  - The left drawer, `Sidebar.tsx` (sidebars/): Workspaces (every folder a
    machine's sessions run in, its open tabs first, then its other sessions,
    each with its state; folders of the same name on one machine carry
    their parent, "me/shop" and "srv/shop", unless the user named them; a
    session without a title takes its folder's name; the machine's name
    shortens before the folder's or the title's), Other folders (sessions
    whose server didn't say where they run), Machines (connection dot, session count, address, "via
    <host>", the machines its host lists that this phone can't reach, its
    tools, Rename, Remove; "+" offers "Scan a QR code" and "Enter an
    address" (Remote access)) and "Bots ·
    <machine>", under the desktop's "Search tabs" field (`searchSidebar`:
    a workspace whose name matches keeps its sessions, else the sessions
    whose title does; machines by name or a session's title; bots by
    name; "No matching workspaces or sessions").
  - The right drawer, headed by the desktop's activity rail
    (`ActivityRail.tsx`, `rail.ts`, after workspaces/presentation.rs
    `LayoutTool` and workspace/right_sidebar.rs): Files, Git, Git History,
    Engram, Agents, Usage & Stats, Sessions, Profiles, Providers and
    Configuration, in the
    desktop's order, as a row (a phone's drawer is narrow). The docked
    tools switch the drawer: `FilesSidebar.tsx`, the desktop's right
    sidebar for the shown session's folder, read-only (see "The right
    sidebar" below: Files, Changes ±N, Branches and History, and the
    footer with the branch and clean / ±N), or the Agents dock
    (`src/agents/AgentsDock.tsx`); Engram opens Memory there; Usage,
    Sessions, Profiles, Providers and Configuration open their screens
    (Profiles and Providers on the shown tab's machine). Left out:
    Architecture Docs, Devices and Gentle Tower (local to the desktop).
  - `PaletteSheet.tsx`: a full-screen search with the desktop's category
    chips (palette/mod.rs `Category`: All, Commands, Workspaces, Tabs,
    Files, Branches, each with its placeholder). All lists the workspaces
    (6, with "N tabs · current"; opening one shows its tab), the
    commands (12: the "Gentle Shell" section of commands.rs
    `screen_rows` the phone reaches, in its order: Agents, Profiles,
    Sessions, Memory, Usage & stats, Providers, Settings, Add a machine;
    then this app's screens (Scan a QR code, Remote access, About, the
    Settings pages) and each machine's Memory and Bots), and once
    something is typed the machines
    with their sessions, the shown session's folder's files (8,
    `src/files/walk.ts`: read with `fs_list` breadth first, ranked as
    fuzzy.rs `rank_files`) and local branches (5, the current one first;
    opening one opens Git there, since the desktop's switch would be a
    write). Workspaces starts with the machines (a new session on a
    connected one) and adds the recent folders (a new session there);
    Tabs, Files and Branches list theirs alone. Slash commands belong to
    the composer and are not in the palette.
  - `NoticesSheet.tsx`: the sessions that need you, then the failed ones.
- Pure rules, each tested: `src/state/tabs.ts` (the open tabs and the shown
  one, saved under `gentle-shell-mobile/tabs/v1`, scoped like the machine list on
  the demo relay), `src/shell/sidebar.ts` (Workspaces, Other folders,
  Machines and Bots, ported from `place_sessions` and the sidebar's
  sections), `src/shell/palette.ts`, `src/shell/notices.ts`,
  `src/screens/settingsPages.ts`.
- Settings (`src/screens/SettingsScreen.tsx`, `settingsPages.ts`): the
  desktop's categories as a list, then a page; only the ones with
  something on a phone are listed. The pages that read a machine's Gentle
  Shell pick the machine as Usage & stats does (`src/settings/
  MachineDesktop.tsx`: the connected machines with a session to ask
  through, a picker when there are several) and ask through that session's
  Desktop link:
  - General: Gentle Shell (`get_status`: the Status chip, OK or Needs
    attention with "Run /gentle:doctor in a session to repair it.", and the
    rows Persona, Dev binary, Delegation assets, Review assets, Models as
    shell_status.rs words them), Where agents run (the machines, a link to
    Remote access), Voice (the dictation language and
    a button to its Voice models page), Diagnostics (this app's). The desktop's Home, Agent
    dir, Config dir, Launcher and setup checklist read that computer's own
    files (settings/snapshot.rs): no relay message reads them, and the page
    says so. Workspaces and Report a bug have no phone meaning (closing a
    workspace's last tab; a report of the desktop's logs).
  - Appearance (`AppearancePage.tsx`), in the desktop's pages and order:
    Workspace (the composer's input style, Thinking in the chat, the task
    list's look, corner, progress on tab and notices), Typography (the
    interface size; interface, code and terminal fonts, system families
    only; code and terminal sizes), Themes (the library with its
    All / Dark / Light / Animated filter) and Visual effects (transparency
    and opacity, decorations, scene motion, animate while you work, typing
    kisses, panel borders with Custom's color). See "Themes" below.
  - Agents: Gentle AI (background.rs `gentle_ai_section`): Persona
    (`get_config` `persona`; a choice sends one `set_config`
    `{store: "persona", data: {mode}, expectedRevision}`), Send helpers to
    the background (`get_background_subagents`; the switch sends
    `set_background_subagents {policy}`, Gentle Shell's confirmation shows
    exactly and only Turn on / Turn off resends it with its token),
    Background subagents (what decided it) and Permissions (new sessions)
    (`get_permission_mode`'s default). Each write shows a spinner while its
    one request is out; refused, the previous value comes back with the
    reason ("Not saved: …", "Not changed: …"; a stale revision reads the
    store again). Per session still points at the session's own controls.
    Agent UI is left out: a remote session keeps its host's mode
    (session/rpc.rs `sync_genui_mode` 1993-2000).
  - Models: Profiles & providers (models.rs `providers_section`): Active
    profile and Profiles from `get_config` `profiles`, Sign-ins from
    `get_auth_status`, the desktop's note, "Manage profiles" (Profiles)
    and "Providers". Model defaults and Custom providers read that
    computer's Pi `settings.json` and `models.json`: left out, said so.
  - Remote access (`MachinesScreen.tsx`: the machines, add, Scan a QR
    code, rename, remove, a host's machines), Notifications (see
    "Notifications") and About (version, transport, third-party
    licenses).
  - Left out, each with its reason in `settingsPages.ts`: Integrations
    (MCP servers come from that computer's `mcp.json`, which no relay
    message reads; Maestro, Music and Gentle Tower are local),
    Extensions (packages come from that
    computer's `settings.json` and npm folder; no install from a phone),
    Keyboard and Devices.
  Usage & stats (`StatsScreen.tsx`) is
  its own screen when no tab is shown: the Usage view below for one
  machine at a time.
- The desktop's full-window screens over the shown tab
  (`src/shell/ShellOverlays.tsx`, framed by `src/ui/OverlayScreen.tsx`),
  each through its own Desktop link to the shown session
  (`src/controls/desktopLink.ts`, `useDesktopLink.ts`: it follows the
  session, shared with its tab, and asks once its snapshot came):
  - Sessions (`src/sessions/`, features/sessions): that machine's past
    conversations, "This project" / "All", search, pages of 50
    (`list_sessions`), the current chip, "N msgs · time ago"; opening one
    resumes it in the same tab (`switch_session` by id, then the
    conversation is attached again for its new snapshot); another folder's
    can't open from here and says so, naming the machine; New session is
    Pi's `new_session` in this tab. The relay's `open` with `resume` is
    refused to anyone but a client on that machine (server host.rs `act`
    2083-2088: "only a client on this machine may choose how an agent
    starts"), so the phone resumes as the desktop's remote tab does
    (docs/remote.md "Past conversations (`/resume`) on a remote tab").
    Renaming and deleting a past conversation are not offered for another
    machine, as on the desktop.
  - Usage (`src/usage/`, features/usage): Subscription (one card per
    provider of `get_subscription_usage`, the session's model's provider
    first and "in use", plan, pending / stale / error / unavailable,
    refresh disposition, meters with their reset, "updated Nm ago";
    Refresh asks `refresh_subscription_usage` first) and Local stats
    (`get_usage_stats` with `scope: "all"`: All time / 30 days / 7 days,
    the five tiles, input / output / cache, the 30- or 7-day chart with
    its Tokens / Cost toggle and peak, the Models, Providers and Projects
    tables, the truncation notes). Pure rules in `src/controls/stats.ts`,
    the reader in `statsReader.ts`, the chart in `UsageChart.tsx`.
  - Agents (the right drawer's, `src/agents/AgentsDock.tsx`,
    agents_dock/): "Agents" with "N active · M done · $cost" and a live
    dot, one row per helper (status dot, agent, model · effort, tokens ·
    cost), its activity on a tap (`get_subagent_thread`), Back to agents
    and Stop for an active one (`cancel_subagent`); read with the session
    controls' reader (`controls.ts`, shared with the composer's helpers
    sheet) every 3 s while one works. The helper's label and run time come
    from the agent's activity widget on the desktop, which the phone
    doesn't read.
- `src/navigation/RootNavigator.tsx`: the shell, then a machine's tools, a
  file, Settings and Usage as stack screens over it.
- `src/ui/`: the shared pieces in the desktop's look: `common.tsx` (the
  button: Primary on the accent gradient with its lift, Secondary, Ghost,
  Danger; the section label), `BottomSheet.tsx` (the island sheet over the
  220 ms scrim, entering on `pop_in`), `OptionRow.tsx`, `Lucide.tsx` (the
  chrome's icons), `MachineSheets.tsx`, and `SandboxedHtml.tsx`, the web
  view html surfaces draw in (mounted with `HtmlRendererProvider` in
  `AppRoot.tsx`: the inline document only, scripts on, no file access or
  storage, every navigation after the first load refused).

## Profiles

`src/profiles/`, after the desktop's Profiles screen (crates/app/src/
features/profiles: view.rs, view/profile_list.rs, view/table.rs,
view/footer.rs, view/confirm.rs, actions.rs, pins.rs) as its remote tab
runs it (docs/remote.md "Profiles on a remote tab"): everything goes to the
machine's own Gentle Shell over the Desktop channel. Opened from the
activity rail, the palette, the menu and the profile status icon's sheet
("Edit profiles…", `src/shell/EditProfilesContext.ts`), all for the shown
tab's machine and session, and from Settings › Models ("Manage profiles"),
which borrows a session there.

- Reads: `get_config` `profiles`, `pins` and `profile_fallbacks`,
  `list_agent_definitions`, `get_profile_binding` and the session's
  `get_available_models` (RPC). Opening writes nothing.
- A store that is neither `ok` nor `missing` is never written. A
  `profiles` store Gentle Shell reports as invalid shows the desktop's
  error ("Cannot open agent profiles because Gentle Shell reports its
  profiles store as invalid. Fix or remove profiles.json, then open
  Profiles again.", files.rs `rpc_load` 488-492) and nothing else. A
  missing one is created only when the person taps "Create the profiles
  store" and confirms, with the desktop's seed: one profile, "current",
  holding the `models` store's routing normalized, the default only when
  it routes anything (store.rs `bootstrap_profiles`; an unreadable
  `models` store seeds it empty, as on the desktop, and the sheet says
  so). Invalid or unreadable `pins` turn the pin actions and Delete off
  with the reason (Delete waits until the pins can be read, since a
  pinned profile can't be deleted). Settings' persona follows the same
  rule.
- The list (the default marked), New, Duplicate, Delete; the selected
  profile's header (Used in this session, Default for new sessions, Used
  in this repo; "Global default: …", "Repo pin: local … · declaration …";
  Orchestrator Organic / Full delegation; Controlled Engineering Off / On);
  the Routes (orchestrator, every agent, each agent the machine defines and
  each the profile routes: Model, Effort, and Tier for the OpenAI models
  that offer Fast) with All Fast.
- `document.ts`: the document read stays as the JSON value it came as;
  a Save sends one `set_config` `{store: "profiles", data,
  expectedRevision}` (the global target's `writeRevision`) whose data is
  that value with only the edited fields changed, checked before it goes
  (model ids, levels, tiers, kind and version, and that the profile is in
  the document: a Save never creates one). Saved without edits it is
  value-identical to what was read; unknown top-level keys, unknown
  agents and unknown fields of a route are kept. Gentle Shell owns the
  bytes: it writes the file itself, and may normalize it as the desktop
  does (store.rs `serialize_profiles`); when what it answers differs from
  what was sent, the editor says the store was rewritten and shows what
  came back.
- What JavaScript can't carry back unchanged makes the store read-only,
  with the reason (`src/settings/jsonSafety.ts`, scanning the answer's
  JSON text without parsing its numbers): a number a double can't hold
  (an integer above 2^53 such as `12345678901234567890`, a decimal such
  as `0.10000000000000000001`, `1e400`) or an integer-like key (`"10"`,
  `"9"`, `"2"`, which JavaScript moves to the front of its object). New
  and Duplicate refuse such names. A request over the Desktop channel's
  64 KiB (desktop_rpc.rs `MAX_REQUEST_BYTES`) is refused before it is
  sent. A key written twice in one object, a key named `__proto__`
  (JavaScript code that assigns it sets an object's prototype instead),
  and a document nested deeper than 512 levels, are unsafe too. The
  editor never adds a `__proto__` key (an agent row, a seed); keys named
  `constructor` or `prototype` are ordinary keys and come back as read,
  and a name only inherited (`toString`) is never taken for a profile.
- One choke point for every store write (`src/settings/desktopConfig.ts`):
  `writeConfig` is the only code that builds a `set_config`, and it takes
  a `WritableStore` token that only `StoreWriter`'s guard mints, from the
  store state as last read, at the moment of the write. The guard refuses
  ("Nothing was written: …") a store that is not `ok` (except the explicit
  seed of a `missing` one), one that would not come back as read or whose
  answer text is missing, one whose last write's outcome is unknown, one
  being read again, and any write while another is in flight. The token's
  type can't be named outside that module and `writeConfig` refuses one the
  guard did not mint, so no screen can write around it. The token is
  checked again when the session is live, right before sending: if the
  store was read again with another revision, is being read again, or is
  no longer writable, nothing is sent ("Nothing was written: the … store
  changed meanwhile; read it again."). Profiles, `pins`,
  `profile_fallbacks` and Settings' persona all write through it. With
  unsaved edits and a store the guard won't write, the actions that save
  first (Make default, Use in this session, Use in this repo, Publish to
  repo) are off with the reason. Without edits, Make default stays off on
  such a store too, with the reason: `apply_profile` in `default` mode
  makes Gentle Shell record the default in profiles.json itself
  ("Gentle Shell would rewrite this file"). Use in this session still
  applies the profile (it binds the session; no store is written from
  here), and Discard drops the edits.
- The store write is a barrier below the screens too
  (`src/relay/desktopMethods.ts`): every Desktop method the app sends is
  classified as a read (`DESKTOP_READS`) or a named write that changes no
  configuration store (`DESKTOP_WRITES`); `desktopPayload`,
  `RelayClient.desktop`, `ConversationSession.desktopRequest` /
  `desktopWrite` and `DesktopLink.request` / `write` refuse anything else
  before sending (`DesktopMethodRefused`, "… Nothing was sent."), the
  store write `set_config` above all, however its name is built. A
  `set_config` is built only with a capability handed out once, which
  `desktopConfig.ts` claims when it loads, for `writeConfig` alone; the
  types features get can't name it. (Editing `desktopConfig.ts` under
  Fast Refresh needs a full reload: the capability can't be claimed
  twice.)
- Edits are a local draft ("N unsaved") until Save. Leaving the profile
  with edits (another profile, New, Duplicate), the screen (Back, the
  header, a swipe: react-navigation's `beforeRemove`) or the machine (the
  picker) asks first: Cancel, Discard, Save and continue (actions.rs
  `leave`). If the machine drops while there are unsaved edits, the
  screen stays on it, says "<name> is not connected. Your unsaved edits
  are kept here; nothing can be saved until it is back." and turns every
  write off; without unsaved edits it moves to another machine and says
  which ("<name> is not connected, so <other> is shown now."). A refused
  write leaves
  the draft and says why ("Not saved: …"; a revision conflict also reads
  the store again and never retries). A write whose outcome is unknown (a
  timeout, a detach, a stopped link, an answer that can't be read) says
  "The outcome is unknown", keeps the draft and reads the store again;
  nothing else is written until that read worked ("Read again"). One
  write at a time: a lock taken before anything is sent. A write (a
  store, an apply, a clear, the persona, the background helpers) waits
  at most 5 seconds for the session to be live (`DesktopLink.write`,
  `WRITE_LIVE_LIMIT_MS`); past that nothing is sent, the lock is let go
  and it says the machine is not reachable, so no write goes out later
  than it was asked for. Leaving the editor, or the link being let go,
  cancels a write still waiting: it is never sent afterwards. A re-read
  without the selected profile (deleted elsewhere) drops the selection
  and its draft and says so. New, Duplicate and Delete write the store at
  once, as on the desktop; Delete then follows `profile_fallbacks` from
  the store as last read (actions.rs `delete`, `follow_fallbacks_rpc`):
  the profile's chains are removed in a second `set_config`; a missing or
  invalid fallbacks store is left alone, as on the desktop; an unreadable
  one is named in the confirmation and the result; a failed second write
  says the profile is gone and its chains are still listed. An
  `apply_profile` answer that doesn't name the profile and mode asked is
  not taken as success (env.rs `land` 652-664). Make default and Use in this session
  save first, then `apply_profile` (`mode` `default` / `session`) with
  Gentle Shell's confirmation shown exactly. Use in this repo and Publish
  to repo write the `pins` store's `local` / `repo` layer with
  `set_config` (the desktop does the same through the channel, pins.rs
  `local_pin_write`, `repo_pin_write`). Clear session binding is
  `clear_profile_binding`. Delete asks first with the desktop's words
  ("Delete profile?"; the models.json named is the machine's); Publish to
  repo and Clear session binding also ask first on the phone, where the
  desktop doesn't. Publish's sheet names the profile, the folder and the
  direction (declare or remove), and says when unsaved edits are saved
  first; the direction and the pins revision are fixed when it opens, and
  if the pins changed by the time the write would go, nothing is written
  to them and it asks again. Use in this repo is fixed the same way when
  pressed. The pins go to the
  repository of the session's folder, which is shown beside the pin
  actions and in Publish's sheet; opened from Settings (a borrowed
  session) the editor has no folder of its own to name, and the pin
  actions are off with the reason.
- Left out: Rename (several writes that follow the fallbacks and the clone
  pin), Import and Export (the desktop's file dialogs; no phone meaning),
  typing a custom model id, editing the profile fallbacks, and the Sign in
  offer in the status line.

## Providers

`src/providers/`, after the desktop's Providers screen (crates/app/src/
features/providers) for a tab of another machine (docs/remote.md "Signing
in there"): the machine's own sign-in helper over the relay, gated by the
`login` flag of its `hello`; without it the screen says so by the
machine's name and sends nothing.

- `session.ts` (`LoginSession`): `login_open` (`gn-login-<n>`), then
  `list`; one flow at a time (`login` with `provider` and `authType`,
  `response`, `cancel_prompt`, `cancel`, `logout`), `login_close` when
  the screen goes. The provider list and ids are the machine's.
- The screen: whose credentials they are, "Search providers", Signed in /
  Subscriptions / API keys with counts, one row per provider (its initial
  on a tile, name, "signed in" or "env", how it signs in and where its
  requests go, Sign in / API key / Sign out where the desktop offers them;
  Sign out asks with the desktop's words); the flow: the sign-in page's
  host (it opens only on a tap and only past the terminal's link check,
  `src/terminal/ui/LinkSheet` `checkLink`; refused, the reason shows), a
  device code with Copy code and its verification page (the same rule),
  the helper's last three lines, the prompt, and the outcome; Cancel or
  Back. The desktop opens the browser and copies a device code at once;
  the phone waits for a tap. A page's full address shows under its host
  before it opens.
- The machine: the one asked for (the shown tab's, or Settings') and no
  other; not connected, it is named and nothing is offered. Only without
  one asked for is a connected machine shown (a picker when several); the
  one shown is the choice, and if it drops no other takes its place:
  "<name> dropped; pick a machine".
- Each prompt and result belongs to the flow that asked. The helper's
  messages carry no flow id and its prompt numbers are its own counter,
  so a cancelled flow takes its helper with it: "Stopping the previous
  sign-in…" shows while the helper gets 3 seconds (`CANCEL_DRAIN_MS`) to
  end that flow, then (at its end or when the bound passes) the helper is
  closed and a fresh one opened with a new id; messages are matched by
  helper id, so nothing late from the old helper reaches a later flow.
  Within a helper an answer goes only while its flow and prompt are the
  ones shown, and a `done` counts only for its provider. An answer that
  can't be sent ends the flow with the reason. A `login_opened` after the
  helper closed is ignored. A relay `error` during a flow is shown, ends
  it and closes the helper. A
  dropped connection ends the helper with nothing sent; once the machine
  is back a new one (a new id) is opened.
- Every `login_open` is bounded: a helper that has not answered within
  10 seconds (`OPEN_LIMIT_MS`) is closed and the screen says "The sign-in
  helper on the machine did not start within 10 seconds, so it was
  stopped. Try again to start a new one." with a Try again button, which
  opens a fresh helper (a new id). The phone opens helpers sparingly: never
  two within a second (`MIN_HELPER_GAP_MS`), and after more than three
  cancels in a row each new helper waits 2, 4, 8, 16, then at most 30
  seconds (`helperBackoffMs`); "Stopping the previous sign-in…" then says
  when the new one starts. A sign-in that ends by itself (signed in or
  failed) starts the count over.
- While a sign-in flow shows, the screen can't be captured
  (`expo-screen-capture`, `preventScreenCaptureAsync` under one key,
  released when the flow closes or the screen goes): no screenshot,
  recording or recents thumbnail of a device code or a prompt. If the
  phone refuses that, a notice says this screen can be captured; sign-in
  goes on.
- A sign-in or verification address passes `checkLink` with a larger
  limit (8192 characters, `SIGN_IN_LINK_MAX_LENGTH`; the terminal keeps
  2048) and every other rule the same, and shows whole in a scrollable,
  selectable box before it can be opened.
- On the demo relay the header says "Demo data: nothing is sent or saved"
  and the fakes keep only a redacted marker of an answer.
- Credentials (`AnswerField.tsx`): what is typed lives only in that
  field's state; it goes out once, in one `login_input` `response` (a
  second submit in the same frame sends nothing), and the field is
  cleared at once; it is cleared too when the app leaves the foreground,
  and dropped with the field on close, unmount or a new prompt (the field
  is keyed by the prompt's id, type and message). A key or a code is
  masked with `secureTextEntry`, `autoComplete="off"`,
  `importantForAutofill="no"`, `textContentType="none"`, no autocorrect,
  autocapitalize or suggestions. The system text menu stays
  (`contextMenuHidden` would remove Paste on Android), and a Paste button
  reads the clipboard once, on its tap, into the field only: at most 65536
  characters, and nothing if the app left the foreground, the field was
  cleared or it went away while the read was pending. Nothing of
  it is stored, logged or put in an error (the relay's refusals never
  repeat what they carried).
- Tabs' agents reload their credentials through the server after a sign-in
  there; the phone asks nothing for them.

## Android's Back

One ordered rule (`src/shell/back.ts`, after the desktop's Escape,
workspace/actions.rs `dismiss_overlay` 801-811): an open sheet, dialog,
palette or notices closes first (`BottomSheet` handles its own Back,
`src/ui/useBackClose.ts`); else an open drawer closes; else a pushed
screen is popped (react-navigation's own Back; the shell passes while it
isn't on top); else, when the shown tab is not the first, the tab shown
before it comes back (the shell remembers the last 20 shown, skipping
closed ones; the first tab when none is left); only from the first tab, or
the new tab with no tab open, with nothing open, does Back leave the app.
`app.json` keeps `android.predictiveBackGestureEnabled: false`, so the
back swipe arrives as Back on every Android version the app runs on.

## Notifications

Settings › Notifications (`src/settings/NotificationsPage.tsx`):

- **This phone** (`src/notifications`): local notifications only, no push
  token and no push server. While the app is connected, the sessions'
  states of every connected machine are compared as the server's
  `push.rs` `changes()` does: → `waiting` is "Needs you", → `error` is
  "Stopped with an error", `working` → `idle` is "Finished"; a session
  first seen, or on a machine not connected, says nothing. The
  notification carries the session's title and "<state> · <machine>",
  nothing of the conversation, one per session (a newer replaces it). In
  the foreground the session on screen (the shown tab) is left out.
  Off by default, as the desktop's alerts; the permission is asked only
  when switched on (a denial keeps it off with a note), and
  expo-notifications is not even loaded until then. A tap opens the
  session's tab (the tap that opened the app too). Android: channel
  `sessions`. The app config keeps the remote side out:
  `["expo-notifications", {"enableRemoteNotifications": false}]` (no iOS
  `aps-environment`), `RECEIVE_BOOT_COMPLETED` and C2DM's `RECEIVE`
  blocked, and `plugins/withoutRemotePush.js` removes Firebase Messaging's
  receiver and both messaging services from the merged manifest. Only
  while the app runs: Android may stop it in the background.
- **Push (Android)** (`src/notifications/push`, module
  `gentle-unifiedpush`): Web Push from the machine over UnifiedPush. The
  phone's subscription is its UnifiedPush endpoint (from a distributor
  app, ntfy for one) with its own keys, given to the machine's
  `/api/push`; the module decrypts each message (RFC 8291) and shows it
  with the app closed. iOS keeps local notifications and ntfy.
- **Live updates (Android)** (`src/notifications/live`): one ongoing
  notification for the working agents, a line per session with the one
  needing you first and the plan's progress; updated by the running app
  and by push; Approve / Deny / Answer when an agent needs you (prefilled
  in the session, never sent by itself); on a locked screen only its
  state. On Android 16 it is promoted as a Live Update with a status chip,
  and with two or more agents its card is about the first one: its title,
  project, plan and buttons, then, when it has no plan to draw, a short
  line for each of the next four. The pill takes the colour of the theme's
  scene when one is vivid enough behind white text, else the accent; the
  progress bar takes the accent; both change with the theme. Every maker gets the same standard promotion
  request; One UI shows the pill once "Live notifications for all apps" is
  on in Developer options, which Settings › Notifications explains on
  Samsung phones with Android 16 or newer (the app can't read that
  switch reliably). Finished ones stay 15 minutes. An ongoing one ends
  when its machine's session list no longer has it active, when the
  machine is removed or has been out of reach for 15 minutes, or 3 hours
  after its last update (app closed). The home-screen widget
  (`gentle-widget`) shows the same agents.
- **Live Activity (iOS)** (`src/liveActivity`, module
  `gentle-live-activity`): a Lock Screen and Dynamic Island card per
  working session, one combined card for two or more, updated while the
  app runs or was just backgrounded. Only in a build made with
  `GENTLE_LIVE_ACTIVITY=1` and installed from Xcode with a signing
  team.
- **ntfy** per connected machine, as the desktop's Remote access ›
  Notifications: on/off, topic URL, access token, a test
  (`RelayClient.notifyStatus`, `setNtfy`, `notifyTest`; `notify` and
  `notify_test` only, checked by `src/relay/notify.ts` against relay.rs's
  rules before they go; raw `send` refuses them). The token field is
  masked, sent once to that machine and cleared; the server never sends
  it back (`tokenSet` only). The server lets only the machine's owner read
  or set it (its own programs, or the owner over the tailnet); a paired
  device or another tailnet user is refused, and the page says so.

## Languages

The interface is in English or Spanish, as the desktop's is (its
`crates/core/locales/en.json` and `es.json`; `src/i18n/README.md` says
what was copied, under which license, and how to add a string).

- Settings › General › Language: System (the default: the phone's
  language, Spanish for any `es-*` locale, English otherwise), English or
  Español. A choice applies at once, without a reload (every string
  resolves when it is drawn; `useT` re-renders its component), and is
  saved under `gentle-shell-mobile/language/v1`; `App.tsx` reads it before the
  first screen draws. No native module is involved: the phone's locale is
  read through Hermes' `Intl`.
- Strings the desktop has keep its key and its exact wording in both
  languages ("Buscar pestañas", "¿Qué cocinamos?", "Tareas", "Sesiones",
  "Perfiles", "Proveedores", "Configuración"); the phone's own strings are
  `native.*` keys. Plurals, relative times and dates follow the desktop's
  rules and its `date.*` texts ("hace 5 min", "20 nov").
- Machine-facing text stays as sent: relay fields, RPC and slash commands,
  the server's own refusals, file names, model ids, and what a generative
  UI surface tells the agent about an edit ("selected 2 rows: …").
- Translated: every screen. The shell (title bar, tabs, drawers, palette,
  notices), the conversation and composer with their control sheets, Usage,
  Sessions, the Agents dock, Settings, Providers, the Profiles editor (its
  refusals and safety notes keep their exact meaning), the machines and
  their add form, the QR scanner and pairing links, the terminal (its key
  row is spoken in the language; Esc, Tab and Ctrl stay names), files,
  Git, bots, memory, the generative UI kinds and markdown's own labels.
  `src/i18n/__tests__/untranslated.test.ts`'s `UNTRANSLATED` list is empty.
- Tests run in English unless they choose a language
  (`setLanguageForTest`); `src/i18n/__tests__/` checks the catalogs'
  parity, the plural rules, the language choice and the main screens and
  the machine's tools in Spanish, and fails on a user-visible literal left
  anywhere.

## Themes

The desktop's seven built-in themes are bundled as its files are
(`src/theme/themes/*.json`, from `crates/app/themes/`; see the README
there for their source and license): Gentleman-Cute (the default),
Gentleman-Sexy, Gentle, Studio, Studio Light, Clay and Clay Light. After
them come the desktop's example themes that draw a built-in scene, copied
unchanged into `src/theme/themes/examples/` with their index
(`examples.generated.ts`, written by `scripts/scenes.generate.mjs`): 21
animated themes, from Aurora to Gentle Panda (the example with a picture,
Gentle Panda Yozakura, is left out with its CC BY-SA picture).
`src/theme/palette.ts` derives the roles from a file as themes.rs
`parse_pi_theme` and ui.rs `Palette::new` do (an example names `bg`, `text`
and `accent` at the top); `src/theme/backdrop.ts` reads its `background`
as model.rs `parse` does (`scene`, `sky`, `speed` 0-16, `cell` 10-40,
`veil` 0-1; only a bundled scene runs).

The appearance settings are the phone's own: stored on the phone
(AsyncStorage, `gentle-shell-mobile/appearance/v2`, `{ version: 2, ... }`; a v1
choice of theme, size and borders is taken over), never written to a
machine. Each has the desktop's settings.json values, default and reading
of a broken value (a broken one reads as its default, one setting at a
time).

Every setting applies at once, with the app open, and is saved as it
applies (`setAppearance` in `src/theme/appearance.ts`): nothing waits
for a reload or a restart. `App.tsx` reads the stored appearance before the
first screen draws (`startWithTheme`). The theme, the interface size
(80-150 %, a step of 10), the panel borders (Off, Theme, Neutral, Custom
with a `#rrggbb` color), the fonts and the code and terminal sizes (8-32
px, 13), the glass's transparency and opacity (0-100 %, 60 % and 0 %, the
desktop's defaults off Linux) and decorations fill `colors`, `palette` and
`type` in place (same objects, same keys); the styles made from them are
`themed` objects (`src/theme/store.ts`), made again in place at every
change, and every component that draws with them redraws through
`useTheme`, keeping its state (an open drawer, a scrolled list, a typed
draft). Code text scales as the desktop's `code_rems` (`codeSize` in
`src/theme/tokens.ts`); the terminal page is made again in the new theme,
font and size (`src/terminal/page.ts`, its CSP unchanged), as after a
renderer restart. Fonts are system families only (`src/theme/fonts.ts`):
a phone does not list its installed fonts and the app bundles none; the
interface font reaches text styles as they are made, and leaves them for
the default.

The other settings are read when drawn (`useStyle`): the input style
(Card, Bar, Prompt, Pill, Soft; `src/conversation/ui/Composer.tsx`), the
task list's look (`src/conversation/ui/TodoViews.tsx`; Panel is the
island on a phone), progress on tab, task notices, Thinking in the chat
and the typing kisses (none with reduced motion). Decorations, scene
motion and animate while you work: `SceneBackdrop` follows them (below).

### Glass

With an animated theme whose decorations are shown, the panels are glass
over its backdrop, with ui.rs `Palette::new`'s formulas: each
role fades from its solid alpha toward its floor with transparency (window
0.90 dark / 0.92 light to 0.30, panel 0.93 to 0.16, surface 0.94 to 0.40,
hover 0.96 to 0.55, raised 0.96 to 0.70, well 0.92 to 0.45), and the text
areas firm up toward opaque with opacity. Popovers, sheets and screens
stay solid, and so do the screens pushed over the app (`common.screen`
is the panel's opaque `ground`, the navigator's content and header are
opaque too; the shell's session and new-session screens use
`screens/sessionSurface.ts`), and the left and right drawers (opaque
`ground`: the desktop's sidebars sit beside content, not over it). Text is nudged to read at AA on
every text area at 92 % over black and white. A `solid` theme stays
opaque; without a backdrop nothing changes. Hiding the decorations stops
the scene and makes the panels opaque at once; showing them brings both
back.

### Animated backdrops

The desktop's twenty built-in scenes and its scene kit run unmodified in a
hardened page (`src/scenes`): a transparent full-screen `<canvas>`, the
kit and one scene as inline scripts under `default-src 'none'` (no
`unsafe-eval`, no network, images, fonts, frames or workers), and a
runtime that replays the kit's ten-number drawing commands as the
desktop's `paint_run` does, at its pace (Fluid 60 fps with half a core,
Smooth 20 fps and Calm 12 fps with 4 %; a heavier frame is drawn less
often, cost ÷ share up to 4 s; three failing frames in a row stop the
scene with its error; Still is one frame, 20 s in). The page posts only
`ready`, `stats` and `error` (`src/scenes/messages.ts` accepts exactly
those); the app reaches it only through `window.__gn({type:'set'})`.

`src/theme/SceneBackdrop.tsx` shows it in a transparent, untouchable
WebView hidden from accessibility, with the terminal's hardened props. It
runs nothing with decorations hidden, holds still in the background, with
reduced motion, on Still, after two minutes without a touch (until the
next one), and (animate while you work off) while the shown agent works or
the keyboard is up, until 5 s after. The desktop's power rules apply
(`src/theme/power.ts`, read with `expo-battery`, which needs no permission
or config plugin): on battery Fluid and Smooth run at Calm, with battery
saver (Low Power Mode on iOS) every scene holds still, and plugged in the
chosen pace runs again; a build without the module counts as plugged in.
The shell (`src/shell/Shell.tsx`) mounts it behind its views for a theme
with a scene and glass panels, over the theme's background, with its sky
under the scene and its veil over it. A scene that fails (a page error,
no first frame in 15 s, renderer restarts given up, or the WebView module
missing, caught by an error boundary) is unmounted for the rest of the app
session and the theme's plain background stays.

Between frames the page moves the shapes itself, as the desktop's window
does: at Smooth it computes a scene whose frames draw the same shapes 8
times a second within 3 % of a core and draws 20 times a second; at Fluid
15 within 8 % and 60; a frame and a half behind, each shape moved between
the two frames around that moment. Calm, Still, the two rain scenes and
frames that change their shapes are drawn as computed. The app takes one
`ready` per page and only for the mounted scene, one `error`, and `stats`
at most once a second; a renderer restart gets the motion and pause of
that moment; a new theme color, light flag, code font, sky, veil, speed
or cell makes the page again; when the restarts give up, or no first frame
comes within 15 s of the page loading (counted in front), it reports an
error (the scene check shows it); an error text that would serialise past
the 2048-character cap is cut to fit.

For the device check, Settings › About hides a scene check: a long press
on the version shows a scene over the page with its reported average and
worst frame cost and pace, and Next scene; another long press hides it.
Off, nothing of it is loaded.

The scenes are generated, committed TypeScript (`src/scenes/*.generated.ts`,
with `src/scenes/LICENSE`): from the repository root, run
`node scripts/scenes.generate.mjs <desktop repository root>`, then
`node src/screens/licenses.generate.mjs`, and commit. The same run copies
the example themes. The desktop's example picture (CC BY-SA 4.0) is not
bundled.

A light theme turns the status bar's text dark and the navigation theme
light. No module outside `src/theme` may compute colors at load from
anything but the theme exports.

## The right sidebar

The desktop's right sidebar docks Files, Git (Changes, Branches), History,
Engram and Agents (`crates/app/src/features/workspaces/presentation.rs`
`LayoutTool::docked` 77-82; `workspace/right_sidebar.rs` 12-48). What
the phone has of it, read-only over the relay (`fs_list`, `fs_read`, git
through `exec`):

| Desktop | Source | On the phone |
| --- | --- | --- |
| Files: tree, lazy folders | files/tree.rs 857-997, 1764-1918 | built |
| Files: "Search files" | tree.rs 1737 (en.json), 1938-2062 | built (filters what is read) |
| Files: another machine's entry menu: Open, Insert Path, Copy Path, Copy Relative Path, read-only | tree.rs `read_only_menu` 2176-2210 | built (long press), but Insert Path (the composer's) |
| Files: ⋯ Refresh, Collapse All, Show Ignored Files | tree.rs `more_menu` 2212-2287 | built |
| Files: header tools (Terminal, Git, Memory there) | tree.rs 2315-2440 | built ("Terminal here" also per entry) |
| Files: new, rename, duplicate, cut/copy/paste, trash, reveal, open in an IDE | tree.rs 1333-1508, 2063-2175 | not built: writes or local only |
| Viewer: text, markdown, highlighting | files/viewer.rs | built read-only (src/files/ui/FileViewer: the app's highlighter, lines, size, Copy Path); the editor is not |
| Changes: Staged / Unstaged / Untracked with counts, fold | files/changes.rs `render_section_header` 1075-1170 | built |
| Changes: row (name, folder, status), per-file diff | changes.rs `render_entry` 1305-1560, `open_entry` 581 | built (the diff inline) |
| Changes: stage, unstage, discard, stash, commit, push | changes.rs 540-1000, 1176-1196, 1670-1860 | not built (writes; argv below) |
| Branches: local, remotes, tags, ahead/behind, gone | files/refs.rs `render_branch` 1102-1177, `ahead_behind` 1472-1489; git/refs.rs 32-60 | built (`src/git/ui/refs.ts`: one `for-each-ref`, its argv in `src/git/commands.ts` `refsArgv`; the local list when the machine can't) |
| Branches: stashes, worktrees, submodules, filter | files/refs.rs | not built |
| Branches: check out, new branch, new worktree | files/refs.rs 1102-1177 | not built (writes) |
| History: commit list | history/view.rs `render_commit` 1163-1310 | built (node, subject, short hash, author, when) |
| History: lane graph, ref chips, commit card, earlier pages, merges folded | history/view.rs 977-1162, graph.rs | not built (needs a log read with decorations in `src/git/commands.ts`) |
| Engram (Memory) | right_sidebar.rs 50-79 | a screen ("Memory here") |
| Agents (the shown agent's helpers) | agents_dock/mod.rs 1-122, session/agents_dock.rs | built (`src/agents/AgentsDock.tsx`, from the activity rail; no label or run time) |
| Pinned generative UI, devices, browser cards | | out of scope (local to the desktop) |

Git writes the desktop runs and the phone does not (each through
`git -c core.fsmonitor=false` with `GIT_TERMINAL_PROMPT=0` on another
machine, git/mod.rs `on_machine` 123-144 and `run` 232-236; per-file ones
add `--literal-pathspecs … -- <paths>`, git/changes.rs `run_with` 42-48):

- Stage: `add -A -- <paths>` (git/changes.rs 54-55); stage all tracked:
  `add -u` (67-68).
- Unstage: `restore --staged -- <paths>`, before the first commit
  `rm --cached -r -q -- <paths>` (58-62); unstage all: `reset -q`, before
  the first commit `rm --cached -r -q -- .` (71-75).
- Discard: untracked `clean -f -q -- <path>`; unstaged
  `restore --worktree -- <path>`; staged new `rm -f -q -- <path>`; staged
  rename `rm -f -q -- <path>` then
  `restore --source=HEAD --staged --worktree -- <from>`; staged
  `restore --source=HEAD --staged --worktree -- <path>` (82-105).
- Stash: `stash push --include-untracked [-m <message>]` (119-125).
- Commit: `commit [--amend] -m <summary> [-m <description>]`, an amend
  without a summary `commit --amend --no-edit` (128-150).
- Push: `push`, without an upstream `push --set-upstream <remote> HEAD`
  (155-171).
- Pull: `pull --no-rebase --no-edit`, `pull --ff-only` or `pull --rebase`
  (git/ops.rs 17-18, core git/ops.rs 33-38).
- Fetch: `fetch --all --prune` (git/ops.rs 13-14).
- Switch: `switch <branch>` (git/ops.rs 70-71; palette/sources.rs 96-106);
  a remote branch: `switch --track <remote>/<branch>` (git/refs.rs
  136-137); a commit: `switch --detach <hash>` (git/ops.rs 75-76).
- Create a branch: `switch -c <name> <at>`, or `branch -- <name> <at>`
  without switching (git/ops.rs 22-33).

## Voice models

Settings › General › Voice models (`src/settings/VoiceModelsPage.tsx`)
manages the speech models dictation runs on. The app uses no speech
service of the phone; without a download, the keyboard's own microphone is
the alternative, and the page says so.

- The page shows the phone's memory and cores, and recommends one model
  from its memory, processor, free space and dictation language, with the
  reason (`src/voice/models/recommend.ts`). The others follow with their
  size, languages, license and whether they are heavy for the phone or do
  not fit.
- Whisper Tiny, Base, Small and Large v3 Turbo (OpenAI, MIT) and Parakeet
  TDT 0.6B v3 (NVIDIA, CC-BY-4.0), converted and quantized. They download
  from huggingface.co on a tap, one at a time, and can be used once their
  size and SHA-256 match.
- Each model's information button shows where it comes from: the Hugging
  Face repository, the exact file and fixed revision, its size and
  SHA-256, who made the original, and links to the file's page (which
  shows the same SHA-256) and to the original.
- A model that finishes downloading is selected by itself when none is.
  Deleting the selected one selects none, even with others installed.
- The mic always shows. With no usable model (none selected, or the
  selected file gone), the mic and its shortcut open this page over the
  conversation, without asking for the microphone; closing it returns to
  the draft (`src/shell/VoiceModelsContext.ts`).
- The microphone permission is asked on the first recording, through
  `gentle-recorder`. Android pauses the app while its dialog shows, so
  the background does not cancel a start then; if the app is still in the
  background once it is answered, nothing records.
- The dictation language (Settings › General › Voice) is a hint for the
  Whisper models; Parakeet detects the language by itself.
- The text appears after speaking, not live: tap the mic,
  speak (up to 5 minutes), tap again; "Transcribing…" shows until the text
  is in the draft. Send waits until then. Cancel, Esc and leaving the
  composer discard it, and nothing is written afterwards.
- Leaving the app stops the microphone at once and keeps the recording;
  coming back transcribes it into the draft. A transcription under way
  stops and starts again on return. Nothing is recorded or written while
  away (`src/voice/local/localDictation.ts`).
- While dictating, the composer draws the voice as a
  live waveform with the elapsed time, and a soft wave while transcribing
  (`src/conversation/ui/composer/VoiceWaveform.tsx`); it stands still with
  reduced motion.
- The model loads while the person speaks and leaves memory after 60
  seconds without use, in the background, when another is selected and
  before its file is deleted (`src/voice/local/transcriber.ts`).
- It needs the native modules `gentle-recorder` and `whisper.rn`; a build
  without them shows no mic, and the page says so.

## Third-party licenses

Settings › About lists the notices of what the app bundles in full
(xterm.js, its fit addon, Symbols Nerd Font Mono with its icon sets'
licenses, the backdrop scenes' MIT notice) and the direct dependencies' licenses, from
`src/screens/licenses.generated.ts`, and credits the voice models
(`src/voice/models/credits.ts`). Regenerate it after changing
`package.json` or `assets/terminal/`: from the repository root, run
`node src/screens/licenses.generate.mjs` (it reads
`assets/terminal/LICENSE.*`, `src/scenes/LICENSE`, the icon-set table of
`assets/terminal/README.nerd-fonts.md` and each dependency's
`node_modules/<name>/package.json` `license`), then commit the result.

## Session controls

After the desktop's session view (`crates/app/src/features/session`), over
the relay:

- RPC commands through `request` (`ConversationSession.command`):
  `get_available_models`/`set_model` (Model), `get_available_thinking_levels`/
  `set_thinking_level` (Effort), `get_session_stats` and `compact` (Context),
  `get_commands` (the `/` menu, asked once, when `/` is first typed),
  `get_state`/`set_auto_compaction` (Context's auto compaction), and
  `bash` for a composer line starting with `!` (`!!` keeps the output out
  of the agent's context), as the desktop's submit.rs `run_shell` does.
- Model: the desktop's picker order (`orderModels`: the current model first
  with its provider, providers by name, catalog order within; one header
  per provider id) and its search field, always shown (rpc.rs, view/
  model_picker.rs, core profiles/routing.rs). A refused list is empty ("No
  models yet. Sign in to a provider."); the chip stays.
- Effort: an empty or refused level list keeps the levels known, at first
  the default five (rpc.rs `refresh_thinking_levels`, state.rs
  `DEFAULT_THINKING_LEVELS`); the chip stays.
- Desktop requests (`ConversationSession.desktopRequest(method, params)`):
  the relay's `{"type":"desktop","session","id","payload"}` with a fresh
  `requestId` (`gn-desktop-<n>`), resolved by the `event` whose widget
  answer carries that `requestId`; a host error, a failed response, Gentle
  Shell's `ok: false`, a 30 s timeout or a stop rejects it. Used:
  `list_subagents`, `cancel_subagent`, `list_jobs`, `get_job_output`,
  `cancel_job`, `get_changes`, `get_change_diff`, `get_config` (`store:
  "profiles"` only), `apply_profile` (`mode: "session"` only),
  `get_subscription_usage`, `refresh_subscription_usage`, `get_usage_stats`,
  `get_permission_mode`, `set_permission_mode`, `get_review_mode`,
  `set_review_mode`, and for the screens over the tab `list_sessions`,
  `switch_session` and `get_subagent_thread` (the relay forwards every
  Desktop method of an attached client: relay.rs `desktop`, server
  host.rs 2532-2539). RPC `new_session` starts a fresh conversation from
  Sessions. Every method is classified (`src/relay/desktopMethods.ts`);
  an unclassified one, or `set_config`, is refused before sending.
- Writes are bounded (`ConversationSession.desktopWrite` /
  `commandWrite`, `DesktopLink.write` / `commandWrite`;
  `src/conversation/liveWait.ts`): `set_permission_mode` (with
  `persist`), `set_review_mode`, `apply_profile`, `cancel_subagent`,
  `cancel_job`, `set_model`, `set_thinking_level`, `compact`,
  `set_auto_compaction` and a `!` line's `bash` go out only if the
  session is live within 5 seconds (`WRITE_LIVE_LIMIT_MS`); past that, or
  once their sheet closed (`useWriteCancel`), nothing is sent and the
  sheet says so. A write whose answer never comes says "The outcome is
  unknown (…)" and the control is read again. `compact` and `bash` keep
  no request timer once sent. The review mode sheet closes on a pick, so
  its change (and the review confirmation over the composer) is bounded
  by the 5 seconds only.
- A Desktop chip shows once its read answered and hides when the session
  refuses it: the desktop asks only for methods its Gentle Shell advertises
  in the channel's probe (session/reads.rs `read_support`); the phone makes
  no probe, so a refusal is how it learns. Reads run when the snapshot comes
  and when a run settles, one after another. Open Helpers and Background
  jobs sheets read again every 3 s while one is at work (the desktop has
  them pushed); an open job output is read every second while the job runs
  (agents.rs `JOB_OUTPUT_POLL`).
- The sheets follow the desktop's chip cards: Context is the ring's popover
  (composer.rs `render_context_control`), the cost opens Usage
  (activity.rs `render_usage_chip`), Helpers and Background jobs are the
  helpers and jobs cards (activity.rs, agents.rs), Profiles applies through
  Gentle Shell with its confirmation and notes (profiles/actions.rs), and
  the changes icon reads "Review changes · N files".
- The plan: the latest `todo` call's `details.gentleTodo.tasks`
  (`src/conversation/plan.ts`), counted as todo_view.rs does (a dropped
  task is settled; the task in hand is the one in progress, else the first
  blocked, else the next pending).
- The `/` menu follows the desktop's `slash_menu.rs` (a bare `/name` being
  typed, names containing the text, a pick fills in `/name `).
- Usage & stats asks each connected machine through one attached session
  (a working one, else the first), and keeps it attached while the screen
  is open.

## The transport seam

`src/relay/index.ts` is the only place the app picks its transport.
`getTransport()` asks `TurboModuleRegistry` for the Turbo Module
`GentleShellMobileRelay`:

- present (a build from the script above): it imports `gentle-shell-mobile-relay`
  (which installs the Rust crate) and wraps it with `fromNative`, which turns
  the native side's JSON text into objects and back, and a `RelayError` from
  `send` into an `Error` with the Rust side's words;
- absent (Jest, Expo Go), or failing to load: it returns the demo relay, a
  `FakeTransport` from `src/relay/demo.ts`.

Settings › About shows which one runs: **Native relay** or **Demo data**.

## What is fake

- On the demo relay every connection goes to the in-memory relay in
  `src/relay/fakeTransport.ts`. Its first launch lists two sample machines,
  Workstation and Laptop, with sessions in every state; any other address you
  add is unreachable. The demo relay keeps its machine list under its own
  storage keys (`src/state/boot.ts`): with the native relay the list starts
  empty and never shows the sample machines.
- The demo relay's hosts answer the session controls with sample data
  (`src/relay/fakeControls.ts`): five models of two providers, effort
  levels, session stats that drop after Compact, `/` commands, two
  subagents, two background jobs, two changed files with diffs, three
  profiles, Claude subscription usage, token use by range with days,
  models, providers and projects (`get_usage_stats`), four saved
  conversations (`list_sessions` paged, `switch_session`, a cancel on
  demand), a helper's thread (`get_subagent_thread`), and Gentle Shell's
  configuration: the profiles document with keys, agents and route
  fields this app doesn't know, the persona, pins and profile fallbacks
  stores, `set_config` with its revisions, conflicts and refusals,
  `get_status`, background helpers with their confirmation,
  `get_auth_status`, the session's profile binding and the agent
  definitions. Tests make a host refuse Desktop methods or RPC commands,
  or lack `desktop` entirely, and make a store `invalid` or `missing`,
  normalize the profiles document on write as Gentle Shell does (store.rs
  `parse_profiles`, routing.rs `normalize_routing`), send a store's value
  as raw JSON text (numbers JavaScript can't hold, integer-like keys),
  refuse a request over 64 KiB, move a store's revision on as another
  editor would, fail a read or a write of one store, swallow an answer
  (an unknown outcome) or answer an apply for another profile or mode.
- On the demo relay each session has a scripted agent
  (`src/relay/fakeConversation.ts`): a prompt streams a thought, some text, one
  `bash` call (running, then done) and a markdown answer; a prompt with the
  word "confirm" asks to approve the call first; Stop aborts it. Tests play the
  same script step by step.
- The demo relay's Workstation also offers every remote tool
  (`src/relay/fakeTools.ts`, sample data in `fakeToolsSample.ts`): a scripted
  shell (`fakeShell.ts`: a prompt, echo, `pwd`, `echo`, `cd`, `ls`, `clear`,
  `exit`, recent output replayed on attach), a small file tree
  (`fakeFiles.ts`), a git repository answered through `exec`
  (`fakeGit.ts`: status, diff, branch, log and the Branches tab's
  `for-each-ref`, as git prints them), Engram
  memories (`fakeEngram.ts`), a bot with assignments, runs, replies and a
  daily rule (`fakeBots.ts`; a start delivers the run to a new session id,
  and tests can hold or refuse starts), a host machine list, and sign-in
  helpers (`fakeLogin.ts`: an account sign-in that shows a sign-in page,
  then asks for the code; a device code; an API key asked as a secret;
  every request recorded as it arrived). A message whose
  capability the host's `hello` lacks is answered "unknown message type",
  as an older server does.

## Choices

- Navigation: react-navigation's native stack rather than expo-router:
  explicit typed navigators that render in plain unit tests. The frame
  itself (title bar, tab strip, drawers) is the shell's own, as the
  desktop's is.
- Drawers: the core PanResponder and Reanimated rather than
  `react-native-gesture-handler` or `@react-navigation/drawer`: two edge
  swipes need no native module. Android's gesture navigation also claims
  the screen's edges for Back, so a swipe very close to the edge may go
  back instead; the chip and the Files button always open them.
- Storage: AsyncStorage rather than `expo-sqlite/kv-store`: the machine list is
  one small JSON value, AsyncStorage is the mainstream choice with a Jest mock,
  and it doesn't pull in SQLite.
- Motion: react-native-reanimated. Durations and curves follow the desktop
  app's `crates/app/src/shared/ui.rs`. Every animation is still when the OS
  asks for reduced motion.
- Icons: the desktop's Lucide names, drawn with react-native-svg
  (`src/theme/Glyph.tsx`, `src/ui/Lucide.tsx`).
- Transcript: the core `FlatList`, inverted (its end is offset 0, so it stays
  pinned while the last row grows), rather than a list library.
- Keyboard: Reanimated's `useAnimatedKeyboard` (already a dependency) rather
  than `react-native-keyboard-controller`: it follows the keyboard frame by
  frame on Android's edge-to-edge windows, where the window no longer resizes
  and `KeyboardAvoidingView` misjudges, without another native module.
- Terminal colors: the theme's 16-color table as the desktop picks it
  (`src/ui/ansi.ts`, themes.rs `gentle_ansi` for the bundled themes,
  `derived_ansi` otherwise).
- Terminal: xterm.js (`@xterm/xterm` 6.0.0 and `@xterm/addon-fit` 0.11.0,
  pinned devDependencies, inlined from `assets/terminal/xterm.generated.ts`)
  in `react-native-webview` 14.0.1 (native, Expo SDK 58's version, New
  Architecture): a real VT emulator that needs no native terminal module.
  `react-native-webview`'s props type reduces to `never` under RN 0.88's
  types, so `TerminalScreen` types the component locally.
- Native modules added for the conversation (each needs a rebuilt APK):
  `expo-image-picker` (attach images), `expo-image-manipulator` (downscale
  to 1600 px and re-encode as JPEG: a phone's camera photos go over mobile
  data, where the desktop attaches up to 20 MB as is),
  `expo-file-system` (read a small image's bytes unchanged) and
  `expo-clipboard` (a code block's copy button).
- `expo-screen-capture` (native code; needs a rebuilt APK): blocks
  screen capture while a provider sign-in flow shows (Android
  `FLAG_SECURE`). Its manifest also asks for `READ_EXTERNAL_STORAGE`
  (API ≤ 32), `READ_MEDIA_IMAGES` (API 33) and `DETECT_SCREEN_CAPTURE`
  (API 34+) for its screenshot listener, which the app doesn't use.

## Differences from the desktop

The desktop app (`crates/app`, `crates/core`, `crates/pi-rpc`) is the only
reference, for looks and behavior. What stays different, and why:

- Touch instead of hover and splits: tap to unfold a step, long press
  for a tab's menu, drawers instead of side panels on narrow screens,
  "Tap to retry" where the desktop says "Click to retry". Keys only with a
  hardware keyboard.
- No toasts or bell rows for a session's `notify` errors: they are notices
  in the conversation.
- History pages only grow toward older messages (the desktop keeps a 3-page
  window and pages back down): the newest messages stay in place, so
  scrolling back down needs no re-attach; a huge message shows its last
  chunk only.
- Picked images are downscaled to 1600 px JPEG (mobile data).
- The Desktop channel: no probe of advertised methods; a refused read hides
  its chip.
- Bots: replies (`bot_assignment_reply_append`) have no desktop counterpart
  (the desktop never sends one; their ids stay 32 random hex digits).
  Submission ids follow the desktop: `desktop-<16 hex>-bot-<n>`. A tap on
  an assignment starts it (`bot_assignment_start`, "starting" until the run
  comes back) or opens its delivered session when the screen is given
  `onOpenSession`.
- Not yet re-checked rule by rule against the desktop: the markdown parser
  (`src/markdown`), the generative UI kinds'
  drawings (`src/genui`, see its README), and the Changes sheet's layout
  (the desktop opens a full review screen).
- On narrow screens the activity rail is a row at the top of the right
  drawer, not a vertical strip on the window's edge (wide windows have the
  desktop's vertical rail), and the desktop's keyboard hints in
  Sessions ("open first match", "close") are Enter in the search and Back.
- Partly built: the interface in Spanish (see "Languages" for what
  is still in English). Settings' Integrations
  and Extensions, and the parts of General and Models that
  read the desktop's own files, are left out (see "Settings").
