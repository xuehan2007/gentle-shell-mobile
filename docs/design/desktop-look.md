# The desktop look, on a phone

The phone app follows the Gentle Shell **desktop** app, not its phone web
client. This page is the visual and structural reference for that: the values
come from the desktop sources at commit `d67fc27` (paths below are in that
repository; it is this page's measurement point, kept as is, while the app's
`pi-rpc` pin has moved on to `8cb2aa0`), and the "On the phone" notes say how each part adapts.

Sizes are px at 100 % (the desktop's rem is 16 px). Where the desktop source
was not read, the value is marked *open*: read the named file before building
that part, never guess.

## Palette roles

Theme JSON → roles (`crates/app/src/shared/ui.rs:257-355`): `panel` pane and
sidebar; `surface` card and composer; `surface_hover` pressed; `raised` user
bubble and selected; `well` code and inset fields; `border` hairlines;
`border_strong` island outline; `popover_bg` islands and menus (opaque);
`backdrop` shadow and scrim.

Gentleman-Cute (`crates/app/themes/Gentleman-Cute.json`): bg `#060407`, panel
`#100A0F`, raised `#2A1523`, border `#563040`, text `#F6EFF3`, muted `#A78E9B`,
dim `#76616B`, accent (petal) `#F095C8`, champagne `#E0C27A`, info `#A9C7EE`,
success `#B4E7C7`, warning `#F2B86D`, error `#FF718F`, selection `#28121E`.
Teal and purple come from the theme's syntax colors (*open*: read the JSON).

Glass: each role fades from its solid alpha toward a floor with the theme's
transparency (`ui.rs:107`), default 0.6. Floating layers are opaque. The
default theme has **no** animated backdrop; scenes belong to other themes.

On the phone: panels are opaque `panel` over `bg` until a backdrop exists;
never fake glass with flat grey.

## Surfaces

| Part | Values | Source |
| --- | --- | --- |
| Island | fill `popover_bg`, radius 18, 1 px `border_strong` at 0.8, shadow `backdrop` 0.34, y 10, blur 30 | `ui.rs:1079-1095` |
| Composer card | radius 16, 1 px `border` (focused: petal 0.45), fill `surface`, large shadow | `session/view/composer.rs:601-625` |
| Field | height 34, px 12, radius 8, fill `well`, 1 px border | `ui.rs:1059-1071` |
| Panel edge | 1 px white at 0.14 (dark themes), no shadow | `panel_borders.rs:14-24` |

## Transcript

Reading column 760 max; composer 720 max; gutter 24, 12 when narrow (< 520).
On the phone the column is the screen width with the narrow gutter.

- **User message**: right-aligned bubble, fill `raised`, radius 16, px 16,
  py 10, max width 560, text 14. Images 160×120 tiles, gap 8. Folds after 8
  lines (`session/view.rs:3711-3760`).
- **Assistant text**: no bubble, flows in the column. Paragraph gap 16.
  Headings in `champagne`. List markers in `info`. Inline code: text `teal`,
  background `popover_bg` mixed 14 % toward teal (`ui.rs:1894-1950`).
- **Code block**: radius 8, 1 px `border`, line height 1.7; header with a
  language pill (radius full, 1 px `border`, px 11, py 3, semibold, fill
  `surface_hover`) and a ghost Copy button on the right
  (`session/view.rs:4096-4140`). Syntax colors: *open*.
- **Thought row**: a button; "✳" (`info` while live, faint when done), italic
  13 muted "Thinking…" with a seconds counter while live, "Thought" when done,
  duration in mono 11 faint, chevron. Live thoughts are open; finished ones
  fold. Expanded body: margin-left 5, pad-left 12, italic 13 muted
  (`session/view.rs:1640-1700`).
- **Step row**: px 12, py 8, gap 8, radius 8; icon tinted by kind; title 13
  muted, one line; subject faint; duration mono 11 faint. Failed: `CircleX` in
  `danger` (`session/view.rs:2090-2130`).
- **Step icons and tints** (`session/view.rs:3456-3487`): bash,
  bash_background, monitor, codemode → code, champagne; read → file-text, info;
  edit, write → file-pen, teal; grep, find → search, info; ls → folder, info;
  todo → list-todo; screen → monitor; subagent* → users, purple; web → globe,
  accent; others muted.
- **Step groups** (`crates/core/src/transcript/steps.rs`): consecutive steps
  that are done, without images and not generative UI collapse into one line
  when there are two or more; failed and running steps never group. Kinds:
  read → Read; grep, find, ls → Search; edit, write → Edit; bash,
  bash_background, monitor, codemode → Command; subagent* → Delegate; names
  containing "search" → Search; web*, fetch, browser → Web; else Other. Labels
  (singular and plural by count): "Read N file(s)", "Searched N time(s)",
  "Edited N file(s)", "Ran N command(s)", "Delegated N task(s)", "Fetched N
  page(s)", "Used N tool(s)". The line is each kind's small tinted icon and
  muted label joined by a faint "·", total time in mono 11 faint, a chevron;
  tapping it shows the member rows (`session/view.rs:2465-2560`, `1064-1085`).
- Spacing: step stacks gap 8; entrance animation only for items first seen in
  the last 300 ms (`transcript_list.rs:118`).

## Composer

The default style is the **Card**: a floating card with its controls inside
(`crates/core/src/input_style.rs:10-14`).

- Inner pad-top 16, pad-bottom 10, gap 8; attachments, then the text (14), then
  one row: attach · model · effort · spacer · context ring · cost · voice ·
  action (`session/view/composer.rs:776-812`).
- Placeholder: "What are we cooking?".
- Context color: `danger` at 90 % and up, `warning` at 70 % and up, else
  `success` (`composer.rs:130-135`). Cost: `$0.55` format, two decimals.
- Model chip: a dot whose color is stable per provider, the model name in the
  accent color, a chevron. Effort: a lightbulb and the level.
- Action button: round; an orbit ring 3 px outside it while the agent works.
- Focus pulse: 460 ms, reach 6 px, sine.
- Activity line above the composer while working: a mono clock in muted, a
  1×10 separator, "✿ phase…" in petal, the current tool muted and truncated
  (`session/view/activity.rs:25-103`). Queue rows: text 12 muted, Edit, "Send
  now" (`activity.rs:393-454`).
- Status icons above the card's right edge (changes ±N, review, permission
  mode), the todo island and the send/stop states: *open*, read
  `session/view/{activity,permissions,todo_island}.rs` and
  `session/view.rs` near 2900-3010 first.

On the phone: the same card, full width minus the gutter, above the keyboard.
The controls stay inside the card; there is no separate chip row. Controls
that do not fit (subagents, jobs, changes, profile) live in the status-icon row
above the card and open sheets.

## Questions

Dialog kinds and icons: select list-todo, confirm shield-check, input
square-terminal, editor file-pen; header icon 28, title 14 semibold; 16 px
checkboxes (`session/view/dialogs.rs:99-108`, `517-530`). Placement on the
desktop: *open*. On the phone: an island sheet above the composer.

## Navigation

Desktop: a title bar with a workspace chip (height 28, radius 8, text 12.5,
folder icon, name, chevron), a tab strip (tab height 28, radius 8, text 12.5,
kind icon 14, a state mark: an orbit while working, a moon when asleep, a 6 px
dot otherwise, a close X), a "+" tab button and icons for layout, notices and
settings (`workspace/view.rs:92-500`); a left sidebar of Workspaces, Machines
and Bots with 26 px rows, text 12.5 and mono 10.5 metadata
(`workspace/sidebars/parts.rs`); a right sidebar with Files, Changes and
Branches; a palette of 44 px rows with a 28 px icon box and a 3×22 accent
selection bar under a 56 px search row (`palette/view.rs`).

On the phone:

- **Top bar** = the title bar: the workspace chip (opens the left drawer), the
  open session's title, notices and a menu.
- **Tab strip** under it, scrolling sideways: one tab per open session with
  its state mark and close, and "+" for a new session.
- **Left drawer** = the sidebar: Workspaces (folders with their sessions),
  Machines (each with its connection dot and sessions) and Bots, as an
  accordion with the desktop's row anatomy at touch height (44).
- **Right drawer** = the right sidebar for the open session's folder: Files,
  Changes, Branches.
- **Palette** = a full-screen search sheet reached from the top bar: sessions,
  machines, folders, slash commands, screens.
- **Settings** = the desktop's categories as a list, then a page: General,
  Appearance, Agents, Models, Remote access, Notifications, About (the ones
  with a meaning on a phone).
- No bottom tab bar.

No phone equivalent: hover states, splits, which-key and key hints, drag and
drop of files. Resize handles exist only on wide windows (below).

## Tablets and foldables

The desktop's sidebar widths (`crates/core/src/workspaces.rs:416-457`):
default 260, minimum 200, maximum 480, never more than 40 % of the window;
dragging the inner edge only resizes (clamped at both ends, never collapses)
and a double-click resets to the default (`workspace/render.rs:120-247`);
the handle is a 6 px strip with a 2×40 petal pill shown while dragging
(`shared/ui.rs:767-789`). The right sidebar yields first when the window is
narrow and floats when not even its minimum fits
(`workspace/responsive.rs` `allocate`, `coexist`). The desktop keeps the
Files sidebar's visibility and width in `workspaces.json`, shown at the
default on a first launch (`workspaces/mod.rs:325-440`); ⌘B toggles it;
Escape closes overlays only, never a sidebar (`workspace/actions.rs:781-796`).

On the phone (`src/shell/layout.ts`), by the window's width in
dp, followed live (fold, unfold, rotation, Split View, Stage Manager):

| Width | Left sidebar | Right sidebar |
| --- | --- | --- |
| under 600 (phone, folded) | drawer, as before | drawer, as before |
| 600–839 (unfolded, iPad portrait, Split View) | docked beside the conversation at its saved width (260 by default; 40 % cap: 240 at 600), or the 42 compact rail | drawer |
| 840 and up (iPad landscape, large foldable) | docked, as above | docked at its saved width, yielding so the conversation keeps 360; under 200 it is a drawer again |

- The workspace chip opens the desktop's workspace menu under it (`menu.rs` `open_workspace_selector`, `tab_panel.rs`
  `tab_placement_menu`), over a scrim (tap or Back closes): first "New
  session on <machine>…" for each connected machine, so that it needs no
  scrolling ("Add a machine" when there is none), then the workspaces
  (8 at most, the current one checked; a pick shows it), "Search
  workspaces…" (the palette on Workspaces, which starts with the machines),
  "Bots" (the shown machine's), "Machines" with each machine (a pick unfolds
  it in the sidebar), its sessions ("<title> · <state>" unless idle, the
  shown one checked) and "Bots · <machine>"; then "Horizontal tabs" /
  "Vertical tabs" and, with vertical tabs, "Compact sidebar". No keyboard
  hints. The Files button shows or hides the docked right sidebar
  ("Show/Hide Files sidebar").
- The left sidebar never hides: its toggle left of "Search tabs"
  (`parts.rs` `sidebar_compact_button`: 34 square, PanelLeftClose,
  "Compact workspace sidebar") turns it into the compact rail
  (`sidebars/compact.rs`, 42 wide): at its top the toggle back
  (PanelLeftOpen, "Expand workspace sidebar"), each workspace's tile
  (28 × 28, radius 6, its name's badge colour at 0.12, outlined in it while
  current, its two initials 11 bold: `badge.rs` `Mark`) with its tabs under
  it (28 × 24, the agent icon and the tab's number in its state's tone, the
  shown one raised) and a "+" (a new session in its folder) under the
  current one or one without tabs, and at the bottom the folder for a new
  workspace (the palette on Workspaces). A tile's tap shows its workspace
  (the desktop's folds it). The choices, both widths
  and the tab layout are kept on the phone (`src/state/layout.ts`); a
  width held back by a narrow window comes back on a wider one.
- Both sidebars' handles (the left one only while expanded): 24 dp to the
  touch, centered in the gap on the card's inner edge, the petal pill faint
  at rest and full while dragging; a double tap resets to 260; adjustable
  for assistive technology (increment and decrement by 20, value 200–480).
  They are the row's last children with no z-index, and are not there
  while an overlay, a sheet, a menu or a drawer is open.
- The docked frame follows the desktop's window (`workspace/render.rs` 620-997): a thin title bar (36, `TITLE_BAR_HEIGHT`)
  across the whole width under the status bar, its buttons 36 square with
  slop to 44, in the desktop's order (Host badge, layout, music, Pages,
  bell, floating terminal, palette, menu; the Pages globe always there, as
  `render_tray` always gives it; no Files toggle where the activity rail
  stands); under it a row of cards over the window's chrome
  (`window`, glass over a backdrop), px 6, pb 6, gap 6
  (`responsive.rs` `ROW_GAP`): the left sidebar's card from under the
  title bar to the bottom, the conversation's card, the docked browser,
  the Files card, and the activity rail at the far right outside the
  cards. Each card is `sidebar_surface`: radius 12 (rounded_xl), `panel`
  (glass over an animated theme), a 1 px panel edge, clipped.
- While the left sidebar shows, the tabs live in it (the desktop's vertical
  navigator): its search field ("Search tabs") at the top, the open tabs
  as its session rows (the shown one raised with the petal marker, close
  X, long press for the tab's menu), "+" for a new session; there is no
  tab strip. With horizontal tabs the strip is at the top of the
  conversation's card and the sidebar lists no open tabs. Its foot has the desktop's Agent and Terminal
  tiles (`sidebars/mod.rs` `new_tab_tiles`, `tab_panel.rs`
  `new_tab_tile`: p 8, gap 6, each 34 high, radius 8, `surface`): Agent
  opens a new session (the new tab, on the shown machine in the shown
  folder), Terminal a
  floating terminal of the shown machine in the shown folder (dimmed
  when no shown machine opens terminals).
- The activity rail (`right_sidebar.rs` `render_activity_bar`): a 42 wide
  card, py 8, gap 4, its toggle at the top (PanelRightClose "Hide panels"
  / PanelRightOpen "Show panel"), the tools in 34 px buttons, the
  configuration tools under a hairline at its foot. A docked tool shows
  the Files card (a medium window's right drawer) with that section; the
  card has no icon row and no Files tab row, only Git's own Changes /
  Branches switch, and keeps the folder header, search, tree and branch
  footer. The handle sits in the gap on the card's inner edge.
- Desktop parity on wide windows:
  - One right-sidebar toggle: where the activity rail stands, its toggle is
    the only one; the title bar drops its Files button, as the desktop's
    layout profiles do (`render.rs` 843-875 `original_controls`). A phone
    keeps the title bar's Files button (its drawer shows the rail as a
    row, no toggle).
  - The title bar's right cluster (`render.rs` 691-880): the Host badge
    while the shown machine is the host (`render_host_chip`: the info chip
    "Host", its hint the address remote machines reach, opening Remote
    access); the layout button (LayoutDashboard, a hairline after it) and
    its menu (`view.rs` `render_layout_menu`: icon, words, a line, the
    shortcut with a hardware keyboard; Close last in danger after a
    hairline). A phone's tab is one pane (splits are out of scope), so the
    menu is "New agent tab", "Floating terminal" and Close “<tab>”. After
    the bell the floating terminal's button (SquareTerminal), in the accent
    while a floating terminal is open.
  - The floating terminal (`floating_terminal.rs`): a card over the
    conversation's card on a scrim (a tap or Back hides it), 12 from its
    edges, at most 704 wide and 45 % high, radius 12, the panel edge on the
    popover fill. Inside it the terminal screen under a 36 high header:
    SquareTerminal, its title ("Terminal in <folder>"), minimise (Minus,
    "Hide terminal") and End (X, "End this terminal", the screen's own
    confirmation). Minimised, the shell keeps running (followed) and waits
    as a thumbnail (its icon, its title, 32 high, radius 8, the well) in a
    strip at the bottom of the conversation's card; shown again it
    attaches to the same shell. The title bar's button and Ctrl+` hide the
    shown card, else show the latest one of the shown machine and folder,
    else open one there (with no place to open one, the last one); the
    sidebar's Terminal tile and the layout menu open a new one. While it
    shows the resize handles are not there (`render.rs` `covered`).
  - The palette on every size (`palette/view.rs`): the categories as the
    desktop's chips (28 high, px 12, rounded, 13; the chosen one in the
    accent over a 14 % tint with a 45 % border); workspace rows with the
    tab count, the current check, Rename (Pencil: the name edited in the
    row, ↵ keeps it, esc gives up; kept on the phone, shown wherever the
    workspace is named) and Close (X: its open tabs close, the sessions
    keep running; the palette stays); the footer's key hints (↑↓ navigate,
    ↵ run, ←→ category, esc close; ↵ rename / esc cancel rename while
    renaming) only once a hardware keyboard is known. On a wide window it
    is the desktop's centred panel (680 × 560 at most, radius 16, the
    strong border) over a scrim; on a phone, the full screen.
  - Hardware-keyboard shortcuts (`app/mod.rs` `define_shortcuts!`): ⌘ on
    an iPad, Ctrl on Android: K palette, ⌃⌘K / Ctrl+Alt+K workspaces, T and
    N new agent tab, W and ⇧W close the tab, Ctrl+Tab / Ctrl+⇧Tab next /
    previous tab, 1-8 a tab, 9 the last, B the Files sidebar, Ctrl+` the
    floating terminal, ⇧O Sessions, `,` Configuration, ⇧A Agents, Escape
    closes; Ctrl+Shift+Space (⌃⇧Space on an iPad) toggles dictation in the
    shown conversation's composer; the Ctrl+Space leader (⇧B compact
    sidebar, B, N, P, 1-9, C, X, :, ⇧W). React Native sends key events on Android only (`onKeyDown`,
    behind the native `enableKeyEvents` flag) and none on iOS without a
    native module.
- Overlays, sheets and the palette stay above the whole layout.
- Back passes docked sidebars by (the desktop's Escape never hides one);
  a sidebar that is still a drawer closes on Back as on a phone.
- The left sidebar keeps the desktop's default width (no handle yet).

## In-app browser

The desktop's browser card (`crates/app/src/features/browser/mod.rs`):
a header (`header` 1281-1631, height 38 = `floating.rs` `HEADER`) with a
globe (a palette for Gentle Design's canvas) in petal, the title (the host,
"Design · <slug>" or "New page", 12.5 medium, at most half) and the
address (mono 10.5 faint, click to type another), then ghost xsmall
buttons: profile, Reload, Copy address, Clear website data, Open in your
browser (↗, `external.rs`), Move to a pane, Dock to the right / Float
(PanelRight / PictureInPicture2), Zoom, Hide (−, the page waits in the
tray) and Close (X). The page sits in a `well` body inset 6 with radius 12
(`body` 1633-1671). Floating it is an island at the bottom right, 560 × 380
by default; docked it is a `panel` column at the window's right, 480 wide
(gentle_core `browser.rs` `CardLayout` 430-480), floated again when the
window can't fit it. The title bar's Pages tray (`workspace/stages.rs`
`render_tray` 1295-1640) is a globe with a petal count; its list has Hide
all, New page, and each page with a tinted icon box, title, who opened it
and its address, Show/Hide and Close. What the user opens (`/web`, New
page) shows at once; what an agent opens (a dev server's loopback URL in a
`bash`, `bash_background` or `monitor` result, Gentle Design's canvas)
waits hidden in the tray (`open_agent_page`, `show_design_canvas`).

On the phone (`src/browser`):

- One card at a time. Under 600 dp it is a full-width, sheet-like card
  under the tab strip; Back hides it (the page stays in the tray). From
  600 dp it floats at the bottom right at 560 × 380, or docks in the right
  column at 480 (keeping the conversation 360; floating when not even 320
  is left); Back passes a docked card by, as a docked sidebar. The dock
  choice is kept on the phone.
- Header: icon, title over address, then Back and Forward (the phone's
  own: the desktop's header has none), Reload, Open in your browser, Dock /
  Float on wide windows only, Hide, Close. No profiles, Copy, Clear
  website data, panes or Zoom.
- "Open a page…" in the menu and the palette opens a blank card with the
  address field (`typed_address`: a bare host gets https://, local ones
  http://); any scheme but http(s) is refused by name.
- The page is a WebView with the app's hardened settings
  (`ui/SandboxedHtml.tsx` `HARDENED_WEBVIEW` and the Android patch: fail
  closed, no downloads, permissions denied), http(s) in the page and its
  frames only, no bridge (no `onMessage`, no injected script), popups in
  the same card.
- The tray is a globe in the title bar: always on a wide window (the
  desktop's), its count only with pages; on a phone's narrower bar only
  while there are pages ("Open a page…" is in the menu).
- Plain http. Agents' pages on a machine are http:// over Tailscale, so
  cleartext is allowed as narrowly as each platform lets: on iOS only in
  web content (`expo.ios.infoPlist.NSAppTransportSecurity` =
  `{ NSAllowsArbitraryLoadsInWebContent: true }`, nothing else of App
  Transport Security; the app's own URL loading keeps HTTPS); on Android
  the application's `usesCleartextTraffic`, set by the local config plugin
  `plugins/withCleartextPages.js` (expo-build-properties is not
  a dependency; a network security config names domains, not the
  tailnet's 100.64.0.0/10 addresses the pages are opened by). The relay is
  raw TCP and unaffected. `src/__tests__/cleartext.test.ts` pins exactly
  these keys.

What reaches the phone. The relay forwards each attached session's own RPC
records (`crates/pi-rpc/src/remote/relay.rs` 1-5), so the phone picks
agents' pages out of them as the desktop does
(`features/session/events.rs` 213-236 for shell tool output and the
`gentle_design` result, 326-335 and 1085-1099 for an extension's
`notify`). It does **not** carry:

- `gentle-open <url>`: the shim runs the desktop app with `--open-url`
  (`platform/shims.rs` 35-36), which hands the URL to the running app over
  its own loopback instance record (`platform/instance.rs` 8-12, 24-33
  `OpenRequest.url`; `main.rs` 125-129). No relay message names a page.
- `/web <url>`: a desktop builtin that never reaches the agent or the
  relay (`features/session/submit.rs` 426-440, `SessionEvent::OpenWeb`).
- Gentle Design's structured `design_canvas` events (Desktop channel); the
  phone reads the legacy result details and notify text only.

Neither the server nor the desktop rewrites a loopback URL for a remote
client (`relay.rs` has only the server's own tailnet and phone-web status,
1725-1760; `crates/server/src/web.rs` serves the phone web client on
loopback). So the phone opens an agent's loopback page through the
machine's address only when that port answers there (`browser/reach.ts`),
and otherwise says why, and how: listen on the machine's Tailscale address
(for example 0.0.0.0) or `tailscale serve` it.

What the server would need for the rest: a relay message for pages an
agent opens, e.g. `{"type":"page","session","url","source":"gentle-open"}`
sent to attached devices, with `gentle-open` in a server-hosted agent
handing its URL to the server (as it hands it to the desktop's instance
record today) instead of starting the desktop app; and, for loopback
pages, either the machine's tailnet address in that message or a
proxied path behind the server's existing `tailscale serve` prefix.

## Motion

`appear` 220 ms ease-out-quint with a 6 px rise; `pop_in` 340 ms spring for
screens, dialogs and menus; `popover_in` 300 ms spring; scrim 220 ms; `pulse`
0.35..1.0 over 1400 ms; spinner 800 ms; `shimmer` 2000 ms; orbit 2400 ms
(`ui.rs:1540-1958`). All stand still under reduced motion.

### Water reminder

The desktop's hydration feature, with its animation and a notification
while the app is closed (`features/hydration/{mod.rs,drops.rs}`,
`gentle_core::hydration`, `settings/hydration.rs`), in
`src/hydration`:

- Settings › Water reminder (the desktop's Notifications › Water reminder
  page, listed right after Notifications): the Reminder switch with the
  desktop's hint, Every (20, 30, 45 min, 1 hour, 90 min, 2 hours; dimmed
  while off) and "Show it now". On by default every hour, kept on the
  phone (`{ enabled, everyMinutes }`, each field falling back on its own).
- The show, over the whole app from the shell (paint only: no touches, no
  focus, hidden from accessibility): `DURATION` 6 s; 28 `DROP` sprites
  falling with gravity, each splashing with an 18-dot ripple and 5 thrown
  pixels; the card (popover fill, strong border, rounded 2xl) rising 14 px
  on the spring over `CARD_IN` 0.08-0.2 with a 13 × 16 pixel glass that
  fills as the drops land; everything fading over `FADE` 0.86-0.98. Water
  is the theme's `info` and a glint of its hue (saturation × 0.5,
  lightness + 0.3 up to 0.95); the glass's walls the text colour at 0.55.
  One Reanimated timeline on the UI thread. Under reduced motion or power
  saving only the card shows, its glass full, with no rain and no rise.
- Timing: the clock starts when the app opens (the shell mounts) and
  reminders fall on whole multiples of the interval from then; changing
  the interval or turning it back on keeps counting from that start, as
  the desktop's hint says. The show plays only while the app is in front.
- With the app in the background or closed: one repeating local
  notification (expo-notifications time-interval trigger, its own Android
  channel "Water reminder", nothing in its data but its kind) with the
  card's words, scheduled again at every app start and every change and
  cancelled when turned off. A repeating trigger has no offset, so it
  counts from when it was scheduled (the app's start, or the last change).
  While the app is open the notification handler hides it, so the show and
  the notification never come together. The permission is the
  notifications' own, never asked at start: the page offers "Allow
  notifications" (channel first, then the system's dialog), says a denial,
  or says the build has no notifications. Local only, as the rest.

## App icon and splash

The app is named **Gentle Shell** on both platforms (`app.json` `name`);
its bundle id and package (`com.gentlemobile.app`), slug and scheme are
unchanged, so links, pairing and installed builds keep working.

The icon is the desktop's pixel rose (the braille `ROSE` art of
`crates/app/src/shared/banner.rs`, laid out as the desktop's
`packaging/icons/generate.py` lays out `icon.svg`: a 9.6 px pitch with
8.4 px dots, the petal gradient light at the top and deep at the bottom,
over a gradient ground with the accent's bloom and a sheen), and it follows
the theme:

- a plain theme (Gentleman-Cute, the default, Gentleman-Sexy, Gentle,
  Studio, Studio Light, Clay, Clay Light): the rose in the theme's accent on
  its background;
- an animated theme: its scene's subject (the koi, the panda in its
  hoodie, the jellyfish, the lantern, the moon, the umbrella in the rain,
  the cabin, the rocket, the sea turtle, the cloud, the rose of Rosefall,
  the pines in the rain, the valve, the rain of characters, EGDEV's red
  cube, the cherry blossoms, the aurora, the fireflies) as 20 × 20 pixel
  art in the theme's own colors and the colors its scene names, on its sky.
  A frame of the scene itself was tried (the scene page in headless
  Chromium): it is a full-window backdrop whose figures are a few pixels
  wide at 48 px, so each subject is drawn big instead;
- a theme without a variant: the rose of the built-in nearest in background
  and accent; an unknown name: the default.

`scripts/icons/generate.mjs` writes every image and the list
of variants (`assets/icons/variants.json`), with Node alone (its own PNG
writer on zlib: no network, no library, the same bytes at every run);
`--desktop <root>` checks the copied rose against a desktop checkout. The
default's images are the app config's (`icon.png` 1024 px, Android's
adaptive foreground, background and monochrome at 432 px, the splash rose,
the favicon); each other variant has iOS's 120, 180 and 167 px icons and
Android's three adaptive layers with a 192 px legacy icon.

Switching (`src/theme/appIcon.ts`, the local module
`modules/gentle-app-icon`, the config plugin `plugins/withAppIcons.js`):

- iOS: alternate icons (`CFBundleAlternateIcons` for iPhone and iPad,
  `setAlternateIconName`). iOS shows an alert at every change, so the icon
  changes only after the person picks a theme (never at start), once the
  choice has held for 1.5 s and the app is in front.
- Android: one launcher activity-alias per variant, one enabled at a time
  (PackageManager, without killing the app). A launcher may drop or restart
  the app's entry when that happens, so the switch waits until the app goes
  to the background, never while in use; the first background also brings
  the icon in line with the stored theme.
- Settings › Appearance › Themes › "Match the app icon to the theme" (on by
  default): off keeps the rose and goes back to it.

Notifications: on Android the small icon is the rose's silhouette (white
on transparent, through the expo-notifications plugin) and each
notification carries the active theme's accent color. A large icon per
theme would need a picture file per notification, so there is none; iOS
draws notifications in its own look with the app's icon.

### Push from the machine (Android, UnifiedPush)

Settings › Notifications › "Push from the machine (UnifiedPush)"
(Android: UnifiedPush with Web Push; iOS: local notifications and ntfy). The
phone's own notifications ("This phone") come only while the app is
connected; push brings the machine's notifications with the app closed.

How it works:

1. The host's server (`gentle-shell-server`, crates/server/src/push.rs)
   sends Web Push to every subscription its `/api/push` keeps, when a
   session of any machine it lists needs you, stops with an error or
   finishes: `{"title","body","state","machine","session"}`, nothing of
   the conversation, encrypted for each phone (RFC 8291, aes128gcm) and
   signed with its VAPID key.
2. The phone's subscription is a UnifiedPush endpoint: a distributor app
   (the ntfy app, for one) registers the app (the official connector,
   `org.unifiedpush.android:connector`, pinned; no FCM, no Google
   services, no embedded distributor) and gives it an https endpoint.
   The app's local module `modules/gentle-unifiedpush` makes the phone's
   own Web Push keys (a P-256 key pair and a 16-byte auth secret, kept in
   the app's private preferences encrypted by an Android Keystore key).
3. Turning it on reads the machine's `GET /api/push` (its phone access
   answers and lets this phone in), registers with the distributor, then
   `POST /api/push {"subscribe":{endpoint,keys:{p256dh,auth}}}`; turning
   it off sends `{"unsubscribe": endpoint}` and unregisters (the keys are
   dropped; the next time makes new ones). A new endpoint from the
   distributor, while the app is open or closed, replaces the old one at
   the machine (at the next start when it came while closed). Any step
   that fails undoes the ones before and is said in Settings.
4. A message reaches the module's receiver with the app open or closed:
   it is decrypted with javax.crypto, read strictly (bounded size, a JSON
   object with a title and a body; anything else dropped) and shown in
   the local notifications' look: the "sessions" channel, the rose's
   silhouette, the theme's accent as the app last set it, one per
   session. Its tap opens
   `gentlemobile://push?via=<machine>&machine=<host's id>&session=<id>`,
   which opens that session's tab (`this` is the host itself; a machine it
   lists is found by its tailnet address).
5. One session's change is shown once: push and the local notifications
   record what they showed (`<session>|<state>`, for 10 minutes) and skip
   what the other already showed.

Requirements:

- A UnifiedPush distributor on the phone (the ntfy app; with ntfy.sh or a
  self-hosted ntfy over https: the server sends only to https endpoints).
  Without one, Settings says to install it.
- The machine's phone access on (Remote access on the desktop, the
  server's `{"type":"web"}` switch) behind `tailscale serve`, so it answers
  at `https://<machine>.<tailnet>.ts.net/`. The address is filled in from
  the machine's MagicDNS name and can be typed (a machine added by IP, or
  Serve on another port). `tailscale serve` maps that root to the
  server's secret `/<prefix>`, so the phone never needs the prefix (the
  relay's `hosting.web.prefix` is answered only to the machine's own
  clients anyway).
- This phone on the tailnet with the Tailscale account that owns the
  machine: `tailscale serve` adds the caller's `Tailscale-User-Login` and
  the server lets in only the machine's owner (a tagged machine has none).
- The notification permission (asked when push is turned on).
- Subscribe at the host: it sends for every machine it lists. The server
  runs its sender only while the host's phone access serves.

No permission is added for it (no boot receiver: the distributor app
keeps its own connection and wakes this app's receiver).

iOS: no UnifiedPush, and Web Push to a native app would need Apple's push
service (APNs, an `aps-environment` entitlement), which this app doesn't
use; Settings says so. On iOS notifications come from the app while it is
connected, and from the machine's ntfy channel through the ntfy app.

Splash: expo-splash-screen is not a dependency, so the app's plugin sets
it. Android shows the rose on the default theme's background (before
Android 12 through the launch window, from Android 12 through the system
splash); each variant also has an Android 12+ splash theme (its background,
its icon), which the module sets for the next launch on Android 13+
(`setSplashScreenTheme`): an activity-alias cannot carry a theme, so
Android 12 and 12L keep the default splash. iOS keeps the template's launch
screen, the same for every icon (iOS has no per-icon launch screen). Once
the JavaScript starts, the first screen draws in the stored theme.

Trademark: the gentle-shell™ and gentle-pi™ names and their logos (the
rose among them) are Alan Buscaglia's trademarks (the desktop README's
trademark notice; Gentle Shell's TRADEMARKS.md). The MIT license covers
the code, not the marks: this app uses the name only to say what it works
with, under the independence and trademark notice in the README.

## Not copied

The rose banner and the "Gentle Shell" wordmark are trademarks: the new-tab
screen shows this app's own mark and the composer, nothing from the desktop's
banner. The app icon is the exception (see "App
icon and splash"), under the same trademark note.
