# conversation

A session's conversation. The data layer below is pure TypeScript;
the screen in `ui/` renders `ConversationSession.view`.

- `types.ts`: the model (items, blocks, questions, agent state, queue, usage).
- `transcript.ts`: pure functions from a `snapshot` and each `event` record
  to a new `TranscriptState`.
- `session.ts`: `ConversationSession`, one session followed over the relay.
- `history.ts`: history pages and chunks (`get_history_page`,
  `get_history_chunk`).
- `queue.ts`: the queued prompts' whole life: the queue from
  `queue_update` (emptied by a settled turn or a reattach not working),
  editing one (`split_for_edit`, held until `clear_queue` answers), Send
  now, Stop, the "already sent" notice and its timer; `PromptQueue` is
  what the screen renders from (`ui/hooks.ts` `usePromptQueue`).
- `tools.ts`: how a tool step reads in one line (`summarize`, the info chip).
- `relayPort.ts`: the relay interface the session needs.
- `plan.ts`: the agent's plan, the latest `todo` call's tasks, counted as
  the desktop counts them.
- `drafts.ts`: the composer's unsent drafts (`DraftStore`), one per
  session; see "Drafts".
- `surfaces.ts`: the generative UI surfaces among the items
  (`selectSurfaces`, `genuiRow`), the extension's answers to edits
  (`surfaceOutcome`) and each surface's send state (`SurfaceSends`). See
  "Generative UI".

The desktop app is the only reference: its model
(`crates/core/src/transcript.rs`, `transcript/steps.rs`, `tools.rs`,
`todo_view.rs`, `message_queue.rs`), its session view
(`crates/app/src/features/session/rpc.rs`, `events.rs`, `history.rs`,
`view.rs`, `view/cards.rs`), its generative UI
(`crates/app/src/features/genui/mod.rs`) and its remote session
(`crates/pi-rpc/src/remote/session.rs`, `relay.rs`), plus Pi's
`json.md`, `rpc-commands.md`, `rpc-extension-ui.md`. Every rule's comment
cites its desktop source; what differs on a phone is listed at the end.

## Model

`TranscriptState`:

- `items`: the transcript, in order. Every item has a `key`, stable for its
  life (tool items: `tool-<callId>`, a repeat `tool-<callId>-<n>`; others:
  `<kind>-<n>` by position in a snapshot, or `<kind>-m<index>` by message
  index in a paged one, so older pages load without changing the keys
  shown). A change replaces only the items it touches; the others stay
  `===`, and a record that touches no item keeps the `items` array itself.
- `questions`: the open questions (`confirm`, `select`, `input`, `editor`)
  with the reader's side (`open`, `sending`, `answered`, `error`).
- `agent`: `working`, `startedAt`, `model`, `thinkingLevel`, `queue`
  (`{kind: 'steering' | 'followUp', text}`, steering first).
- `lastUsage`: the last usage the stream reported with output, or the last
  message's (transcript.rs `last_usage`).
- `diagnostics`: records not handled, by type.
- `loaded`, `streamKey` (the assistant item being written), `seq`.

Item kinds (transcript.rs `Item`): `user` (text, images), `assistant`
(ordered blocks `text`, `thinking`, `toolCall` with `callId`/`name`,
`pending` for a gap; `streaming`, `error`), `tool` (`callId`, `name`,
`args`, `status` running/done/failed, `output`, `images`, `details`,
`durationMs`), `shell`, `notice` (tone info/warn/bad), `custom`,
`commandOutput`.

## Event to item mapping

| Record | Effect (desktop source) |
|---|---|
| `snapshot` | Replaces everything (`load_window`): `user` → user (the agent wake hidden: exactly the wake, or with its `[gentle-agents wake: <uuid>]`, and no images); `assistant` → assistant, then a tool item per `toolCall` with its `toolResult` folded in (none: failed; but running while `isStreaming` for a call of the open turn: the newest assistant message, with no user message after it and not ended in an error or abort, so a reload mid-step draws the step as the live session did); older history pages loaded later keep each shown step as it is drawn, matched by the call (or, for a step shown alone, the result) it came from, never by key; a step shown alone gains its call's name and arguments when the call's page loads; a repeated call id pairs each call with the results that follow it up to the id's next call; a placeholder result (`historyRef`) only when no full one exists; in a paged snapshot (or for a placeholder) a result whose call is outside the window is a step of its own; `bashExecution` → shell; visible `custom` → custom. `omittedMessages` > 0 without paging → a warning notice after the messages (en.json `session.history.omitted`); `historyError: paging_unavailable` → `session.history.unavailable` (rpc.rs `apply_snapshot`, `note_incomplete_history`). `state` → working (`isStreaming`), model, thinking level. `questions` → open dialog questions (an answered one still asked stays answered). |
| `agent_start` | working, `startedAt` set |
| `agent_end` | nothing: still working until `agent_settled` |
| `agent_settled` | not working; streaming ends; running tools fail; no item (the desktop has no "Worked for") |
| `message_start` user | user item (the prompt echo), the wake hidden |
| `message_start` assistant | previous stream ends; new streaming assistant item |
| `message_update` | usage kept when it reports output; the streaming item's block at `contentIndex` (`text_*`, `thinking_*`, `toolcall_start`; an `_end` replaces the block with its `content`; gaps become `pending`); dropped when nothing streams |
| `message_end` assistant | final blocks, `streaming: false`, error (`stopReason` error/aborted), its usage |
| `message_end` custom | custom item when visible |
| `tool_execution_start` | a new running tool item, always (also for a call the snapshot holds), except for the snapshot's open step still running, which it continues |
| `tool_execution_update` | tool output = partial result text; a `gentle_ui` call also takes its partial `details` (a waiting review) |
| `tool_execution_end` | the newest item of that call: done/failed, output, images, details, `durationMs` |
| `extension_ui_request` dialog | opens a question (once per id) |
| `extension_ui_request` `notify` | the session's (see "Session"); nothing here |
| relay `resolved` | closes the question |
| `queue_update` | queue = `steering` + `followUp` (message_queue.rs `parse`) |
| `thinking_level_changed` | thinking level (events.rs) |
| `auto_retry_start` / failed `auto_retry_end` | warn / bad notice |
| `compaction_start` | "Compacting context…" notice |
| `compaction_end` | "Compaction failed: …", "Compaction cancelled", "Context compacted from 200k to ~1.5k" or "… from 999" |
| `extension_error` | bad notice "Extension error (event): error" |
| anything else | ignored, counted in `diagnostics` |

An answer the host took leaves the question answered until `resolved`;
nothing is added to the transcript (the desktop's dialog just closes).

## Session

`ConversationSession` follows the session as the desktop's remote session
does (pi-rpc `remote/session.rs`): it attaches on `start()` (or once
connected) with `historyPaging: true` (relay.rs `paged_attach`), loads each
`snapshot` of its attachment and applies `event`s after it. It re-attaches
after a `detached` that follows the snapshot (one before belongs to the
previous attachment) and after a reconnect. The host's "record too large"
error resyncs: `detach`, then `attach`, and the new snapshot adds the
warning "Part of this session's output was over 32 MiB and was dropped…"
(en.json `session.events.record_dropped`). Any other refusal without an id
ends it (`status: 'ended'`): "The server refused this session:
<reason>." (`refused`). A `detached` whose reason is "the session's agent
stopped", before the connection's first snapshot (not before the snapshot
of a re-attachment, which may still belong to the previous one), ends it
too: "The session's agent stopped: the agent exited with code N." (or
"The session's agent stopped." without a code). The optional `exitCode`
(an integer that fits 32 bits) and `stderr` (string lines) of that
`detached` or of a refusal (relay.rs `detached_with_details`,
`error_with_details`, Gentle Shell `8cb2aa0`) are read as `stop_details`
reads them: line ends cut, blank lines skipped, each line cut to 240
characters with `…`, the last 12 kept (stderr_tail.rs); anything else is
ignored. The lines show under the reason in the ended card
(`view.endedLog`).

Commands go through `request`:

- `send`: a `prompt`, with `streamingBehavior: "steer"` while the agent
  works (attachments.rs `prompt_command`, rpc.rs `send_prompt_with`).
  A line starting with `!` runs on the session's machine instead (submit.rs
  `send` 245-270, `run_shell` 306-337): the RPC `bash` command
  (`excludeFromContext` for `!!`), a running `shell` item at once, the
  `bash_execution_update` deltas streamed into it (events.rs 190-194), its
  exit code at the end (done on 0, else failed), or a result card with the
  error when Pi refuses it (transcript.rs `start_shell`, `finish_shell`,
  `reject_shell`). An empty command sends nothing. The relay carries it as
  any other `request` (relay.rs `command` 2541-2566, host.rs 2509-2530).
  A `/command` gathers the `notify` output its extension answers with,
  until 1.5 s after Pi says `handled`, into one `commandOutput` card
  (rpc.rs `send_prompt_as`, `command_replied`, builtins.rs `Capture`,
  `OUTPUT_GRACE`). Outside a command, only a `notify` error shows, as a
  notice (the desktop: a toast and the bell; see the differences).
- `prompt`: a plain `prompt` (the queue sent after a stop).
- `runExtensionCommand`: a plain `prompt` that resolves only when Pi
  reports it `handled` (rpc.rs `run_extension_command`); surface edits
  use it.
- `requeue`: `steer` or `follow_up` by the message's queue (rpc.rs
  `requeue`).
- `abort`, and any other RPC command (`command`, public for the session
  controls).
- `fetchImage(ref)`: `get_image` for an image the server sent by
  reference; null when the server no longer has it (relay.rs `IMAGE_GONE`),
  a rejection when it was lost on the way (view.rs `fetch_image`).
- `loadOlder()` / `retryHistory()`: the history page before the oldest
  shown (`get_history_page` with its `before` cursor), one at a time,
  accepted only when adjacent (same generation and total, ending where the
  shown start); a page of one huge message is read from its last chunk
  (`get_history_chunk`); a failure offers Retry. `view.history` says
  whether older pages exist and whether one is loading or failed
  (history.rs `Page::parse`, `adjacent`, `fill`, `fetch_history`).

`answer` sends the relay's `answer` and resolves on `resolved`; a refusal,
a timeout or no connection reopen the question with its error.

`desktopRequest(method, params)` makes one Gentle Desktop request: it sends
`{"type":"desktop","session","id","payload"}` (`payload` the JSON text of
`{schema, requestId, method, params}`, `requestId` fresh per request) and
resolves with the `data` of the `event` whose `setWidget` of
`gentle-desktop-rpc` carries that `requestId`, whenever it comes (other
widgets and Desktop events pass by). It rejects with kind `host` on the
relay's `error` for its id, a response with `success: false`, or Gentle
Shell's `ok: false` (`DesktopRequestError`, with its `code`); with
`timeout` after 30 s; with `closed` when the session stops. A matched answer
never reaches the transcript.

## Generative UI

The agent's `gentle_ui` surfaces (`src/genui/`) are drawn in the
transcript as the desktop's `GenUi` draws them (features/genui/mod.rs).

`selectSurfaces(items)` gives one entry per surface id, each
`{ id, anchor, version, closed, details, error }`:

- A version is any `gentle_ui` tool item (running ones too: a waiting
  review carries partial details) or `gentle-ui.event` message whose
  `details` carry a non-empty string `id` (core genui `snapshot`). A docs
  request's `details` carry no `id` and are none.
- The latest version is the last one in the conversation (`sync`).
- The card is drawn at its home (`anchor`): the latest `gentle_ui` call
  naming the id in its details or its args, or the message of a template
  the user inserted (`inserted: true`).
- A closed surface has no card.
- `error` is `parseSurface`'s error for the latest version; the card is
  then genui's error card.

Every other `gentle_ui` call shows a row (`genuiRow`, `render_tool`):
"Drawing…" while it runs without a version, the failure's text, "closed by
the agent", or "vN · updated below" (en.json `genui.surface.*`). A
`gentle-ui.event` message reads "You edited <title>", "You reviewed …",
"You, from …", "You inserted … from a template" or "You asked to add … to
the docs" with its version (genui/view.rs `event_card`).

The screen keeps the entries in a `SurfaceBoard` (by anchor key, outside
the memoized rows, so a later version reaches the row that draws it) and
`Rows.tsx` draws a `SurfaceStep` at each anchor, `GenUiCallRow` at the
other calls.

An edit (`Surface`'s `onEvent`) goes through `SurfaceSends`, one per
session: `eventPrompt(event)` is run with `session.runExtensionCommand`
(a plain `prompt`, also while the agent works: Pi runs extension commands
at once; it counts as sent only when Pi says `handled`). The card then says
"Sending…", then "Sent · waiting for the agent", and its controls stay
locked, until the extension answers (`gentle-ui.outcome`, which the relay
gives only to the attachment that sent the event;
`ConversationSession.onSurfaceOutcome`) or a newer version arrives. An ok
answer or a newer version ends the wait; a refused one, or a send that
failed ("Not sent: …"), shows the error with **Retry**, which sends the
same text again, and gives the controls back.

Html surfaces draw through the renderer an `HtmlRendererProvider`
(`src/genui/HtmlRenderer.tsx`) gives; the app mounts `src/ui/SandboxedHtml`.
- An edit waits at most 15 seconds for its outcome, and no longer than the
  live connection (`surfaces.ts`): then the card says that no answer arrived
  and offers Retry. A late outcome or a newer version still settles it.

## The relay client

`RelayClient.request(session, command)` (`src/relay/client.ts`) sends
`{"type":"request","session","id","command"}` and resolves with the
`response` of that id; an `error` with the id, a timeout or a lost
connection rejects it. `attach(session, {historyPaging})` adds
`"historyPaging":true`. With it `RelayClient` satisfies
`ConversationRelay` as is.

## Drafts

The composer's unsent text is a draft per session, keyed by machine id and
session id (`draftKey`; without a `machineId` prop the relay's
`host:port` stands in). `DraftStore` keeps drafts in memory and saves them
under `gentle-shell-mobile/drafts/v1` 600 ms after the last edit (debounced), at
once when the screen unmounts, and when the app leaves the foreground
(`ui/appDrafts.ts`, AsyncStorage loaded lazily; Jest falls back to
memory). Sending clears the draft (also when the screen was left while it
went out); a failed send keeps it; an empty input removes it. Only the text
is saved: picked images stay in memory for the app run (they hold their
bytes) and a restart restores the text alone, since a picker's temporary
file may be gone. At most 50 drafts are kept, the most recently edited.

## Dictation

The composer dictates with a voice model downloaded to the phone
(`src/voice`), not the desktop's Parakeet: the server has no message that
takes the phone's audio, and the desktop's `voice_*` methods record the
machine's microphone, not the phone's.

- The mic shows beside the action in every build with the native modules
  (`voice/local/app.ts`). A tap starts, another stops; Ctrl+Shift+Space
  (⌃⇧Space on an iPad, the desktop's `ctrl-shift-space`, app/mod.rs 658)
  does the same with a hardware keyboard, in the shown conversation's
  composer only (`voice/shortcut.ts`; the module `modules/gentle-keys`
  catches it while the text field has the focus) and not while the
  composer is disabled. Esc or the cancel control drops the dictation.
- With no usable model (none selected, or its file gone) the mic opens
  Settings › General › Voice models over the conversation instead
  (`shell/VoiceModelsContext.ts`), without asking for the microphone. The
  draft stays.
- Permission is asked on the first recording, never before; a denial says
  so with a way to the phone's settings. Android pauses the app while its
  dialog shows, so that does not cancel the start.
- The phone records first and transcribes after the second tap
  (`voice/local/`): the text appears once, at the end, at the cursor
  (`conversation/ui/composer/draft.ts`), and the temporary recording is
  deleted. Nothing is ever sent by itself, and Send waits until the
  dictation ends or is cancelled, so no words are lost.
- The recorder feeds the microphone level to `voice/levels.ts`, which
  `composer/VoiceWaveform.tsx` draws on the UI thread without rendering the
  composer; silence shows a row of quiet dots.
- The microphone stops when the composer goes away, which discards the
  recording, and when the app goes to the background, which keeps it: it is
  transcribed into the draft on return. See "Voice models" in `docs/app.md`.

## Header state

The pill follows the desktop's tab (workspace `sync_chrome`: the session's
`is_running` and `needs_you`), in the order ended, reconnecting, loading,
error, needs you, working, open: error once the session failed (its
entry in the machine's `sessions` list, `useLiveSession`, says `error`);
needs you while a question is open; working while the agent runs, from
`agent_start` (or a snapshot's `isStreaming`) until `agent_settled`, as
the desktop's `transcript.running`; open otherwise. Subagents or jobs left
running in the background do not make it working.

## UI (`ui/`): the desktop's session view

The screen is redrawn after the desktop app (`crates/app/src/features/session`
at desktop commit `d67fc27`, the design measurement point; the `pi-rpc` pin, which sets the protocol, is `8cb2aa0`; `docs/design/desktop-look.md`). Colors are the desktop's roles
(`src/theme/palette.ts`, derived from the theme file as ui.rs
`Palette::new` 102-252 derives them, opaque); surfaces are `island`,
`card`, `well`, `field` (`src/theme/surfaces.ts`, ui.rs 626-646,
1059-1095); icons are the Lucide names the desktop uses
(`src/theme/Glyph.tsx`).

Pure rules, each tested:

- `steps.ts`: runs of finished steps (steps.rs `StepKind::of`,
  `label_key`, `groupable`, `step_run`, `run_summary`; transcript.rs
  `assistant_visible` 156-173, `step_open_by_default` 139-149; view.rs
  `follows_step` 3309-3321). Labels are en.json `session.steps.*`
  ("Read 2 files", "Searched 1 time", "Ran 4 commands", "Delegated 2
  tasks", "Fetched 1 page", "Used 2 tools").
- `display.ts`: the message fold (view.rs `USER_LINES` 8, `USER_SLACK` 2,
  `BubbleText::from_prompt` 3260-3285), `formatDuration` (ui.rs 2218),
  the turn `clock` (view.rs 3652), the context tone (composer.rs 130-135:
  danger from 90 %, warning from 70 %), the cost (activity.rs 951-965:
  `$0.55`), the provider dot (ui.rs `provider_color` 793-800), the
  language pill's capital (view.rs 4114-4118), the effort icon (effort.rs
  325-337).
- `activity.ts`: the activity line's phase (gentle_state.rs `infer_phase`
  216-312) and the running tool.
- `ui/layout.ts`: the transcript's rows (view.rs `sync_groups` 1053-1091,
  `render_row` 2551-2712): items that show nothing render no row; a
  folded run is one summary row; 24 px above each row, none between
  consecutive steps, 8 px next to an open card.

The screen, top to bottom:

- `Header.tsx`: title, machine and the state, only when the screen stands
  alone; with `underTabStrip` (the shell's tab already shows the title and
  the state) the conversation draws no header. See "Header state".
- `TranscriptList.tsx`: reaching its top asks for the history page before
  (`session.loadOlder`); "Loading conversation…" / "Couldn’t load
  messages. Tap to retry." at the top meanwhile. An inverted `FlatList` of `layout.ts` rows, pinned
  to the end unless the reader scrolled more than 80 px away ("Jump to
  latest"); a row fades in (`appear`, 220 ms, 6 px) only within 300 ms of
  first showing (transcript_list.rs `APPEAR_WINDOW` 118, `appear`
  550-562); while the agent works between calls, the working indicator
  closes it (view.rs `tail_rows` 978-1001). Folds (steps, runs, thoughts,
  message folds) live in `Expanded`, outside the memoized rows.
- `UserBubble.tsx`: right-aligned `raised` bubble, radius 16, px 16,
  py 10, text 14 in the prose style, at most 85 % wide (the desktop's 560
  is wider than a phone); images as 160×120 tiles with `#N`; folds after 8
  lines with "N more lines" / "Show less" (view.rs `user_bubble`
  3711-3815, `image_tile` 3939, `number_badge` 3966, `fold_toggle`
  2426-2455).
- `Rows.tsx` `AssistantColumn`: no bubble, gap 12; the text shows whole
  once the message ends, 8 px after a thought; while it streams a 2 px
  petal line marks it and "Working…" stands in (view.rs 1410-1480,
  `petal_line` 1597-1626). Notices are cards with their icon (view.rs
  `notice_card` 3993-4027). The desktop has no "Worked for" line: the
  `worked` item draws nothing.
- `ThoughtRow.tsx`: "✳" (info live, faint done), italic 13 muted
  "Thinking…" / "Thought", the time in mono 11 faint (counting while
  live, `ThoughtClock`), a chevron; live open, finished folded; the text
  margin-left 5, pad-left 12, italic 13 muted (view.rs `render_thinking`
  1635-1711, `thought_text` 4096-4105; the desktop draws no left rule).
- `StepRow.tsx`: a finished step's quiet line (px 12, py 8, gap 8, radius
  8; its kind's icon and tint, view.rs `tool_icon` 3467-3488 and
  `step_tone` 3456-3465; title 13 muted and subject mono 12 faint from
  `tools.ts` `cardHead` (tools.rs `summarize`, view.rs `card_spec`: a
  command's description as title, a file's whole path); the info chip (a
  file's language, a script's interpreter, a helper's agent; one that only
  repeats the title is left out); +n/−n;
  duration mono 11 faint; chevron); failed: `circle-x` in danger, open
  by default; running: the icon breathes. Open: the card (ui.rs `card`)
  with the same line, the command or diff in a well (6 / 12 lines, "N
  more lines"), the output's last 8 lines ("N earlier lines"), pictures
  and the status footer (view.rs `render_card` 1902-2019, `step_row`
  2090-2230, `code_well` 2232, `output_block` 2323, `status_footer`
  3662). Shells are always cards with a champagne title.
- `RunLine.tsx`: a run's summary (view.rs `run_line` 2470-2548): per kind
  its icon and muted label joined by a faint "·", the total time, a
  chevron; a tap shows the steps under it.
- `SurfaceStep.tsx`: generative UI cards (see "Generative UI").
- `src/controls/TodoIsland.tsx`: the plan as the desktop's task island over
  the top of the conversation (todo_island.rs 20-243, 363-515), folded by
  default (state.rs `TodoIsland::default`). Folded, it sits in its own band
  laid out above the transcript (see "Differences from the desktop"), so no
  line hides under it; unfolded it floats over the conversation, and a tap
  outside folds it (todo_styles.rs `fold_todo_outside`).
- `QuestionDialog.tsx`: the oldest open question as the desktop's dialog
  in the composer's column (dialogs.rs `render_dialog` 99-425,
  `checkbox_box` 517, `checkbox_option` 538, `split_current` 551;
  composer.rs 994-1003 places it above the queue and the activity line):
  Yes / No, option rows with checkboxes, a field and Submit, "N more
  waiting", Cancel (en.json `session.dialogs.*`).
- `ActivityLine.tsx`: the queued messages (text 12 muted, Edit; activity.rs
  `render_queue` 393-466) and the activity line (activity.rs
  `render_activity` 25-390: mono clock, a 1×10 separator, "✿ phase…" in
  petal, the running tool muted (tools.rs `summarize`, activity.rs
  60-69); on the right the status icons, "N queued" and "Send now"). Stop,
  Send now and Edit follow rpc.rs `stop_then` 1471-1513 and `edit_queued`
  1542-1592: `clear_queue` first, then `abort`; Stop puts the queued text
  in the composer, Send now sends it as a new prompt; Edit puts the picked
  message in the composer and queues the others again in their queue
  (`queue.ts` `splitForEdit`), or, once the turn ended, every text in the
  composer.
- `RefImage.tsx`: a transcript image; one the server sent by reference is
  fetched with `get_image` when shown (view.rs `request_images`,
  `fetch_image`); one it no longer has shows as no image.
- `Composer.tsx`: the Card composer (input_style.rs 10-14, composer.rs
  `render_composer` 628-1028, `composer_shell` 601-625, `action_ring`
  40-62): radius 16, `surface`, a petal 0.45 outline while focused, the
  focus pulse (460 ms, 6 px); attachments, text ("What are we
  cooking?"), and one row: attach, model, effort, spacer, context ring,
  cost, the round Send / Stop with the orbit while the agent works. The
  controls are `src/controls/ComposerControls.tsx`; the status row is
  `src/controls/StatusIcons.tsx`; their islands are
  `src/controls/IslandSheet.tsx`.
- `FolderPicker.tsx`, `paths.ts`: `browse`/`open` for a new session.
- Markdown: `src/markdown/` (`parse.ts`, `Markdown.tsx` in the desktop's
  prose style, `CodeBlock.tsx` as the desktop's code card with
  `highlight.ts`, `MermaidBlock.tsx`). While a message streams,
  `parseIncremental` parses again only from the block before the last.

The demo relay and the tests run a scripted agent per session
(`src/relay/fakeConversation.ts`).

## Differences from the desktop, and why

- No toast or bell row for a `notify` error outside a command: the phone
  has neither, so it is a notice in the conversation (events.rs
  `handle_ui` 340-372). Usage warnings (`parse_rate_limit`) are not a chip.
- History pages only grow toward older messages: the desktop keeps a window
  of 3 pages and pages back down (`WINDOW`, `detached`); the phone keeps
  every page it loaded (a page is at most 50 messages, 1 MB), so the newest
  messages stay reachable when the reader scrolls back down, without a
  re-attach. A huge
  message shows its last chunk only (the desktop reads its earlier chunks
  as the reader scrolls). The desktop also renews a grown live tail with a
  fresh `get_messages` checkpoint (`bound_live_history`); the phone does not.
- The desktop's tab title, prompt history picker, key hints and its
  composer styles other than Card are not ported. Voice uses a
  model on the phone instead of the machine's Parakeet (see Dictation). The permission mode and
  review mode chips are (`src/controls`, Desktop channel
  `get/set_permission_mode`, `get/set_review_mode`); the relay forwards
  every Desktop method of an attached client (relay.rs `desktop_payload`,
  host.rs 2532-2538). Their change events are not followed: they are read
  again on the snapshot and after each run.
- `!command` shells: a running shell is not stopped by Stop (the desktop
  has no stop for it either). With picked images it is refused with the
  desktop's warning, as there.
- The task island: folded, it sits in a band laid out above the transcript,
  the room of the desktop's Line style (todo_styles.rs `render_todo_line`),
  so it never covers a row at any scroll position (a phone's pane is
  narrower than todo_island.rs `TODO_WIDE`, where the desktop docks it);
  unfolded, it floats over the conversation as on the desktop.
- Following a session: one attachment per session per connection, shared
  by the open tab and Usage & stats (`follow.ts`); detached while the app
  is in the background and attached again when it comes back; an attach
  refused as already attached detaches and attaches once instead of
  ending. `bash` and `compact` requests have no timer, as on the desktop.
- The list keeps every unchanged row the same object between layouts
  (`layout.ts` `keepRows`), so a streamed delta, a fold or a scroll renders
  only the rows it touches.
- The code colors: gpui-kit's own tree-sitter theme lives outside its
  repository; code is colored with the theme file's `syntax*` roles by a
  small tokenizer.
- Picked images are downscaled (see `ui/images.ts`): a phone sends camera
  photos over mobile data.
- A "That message was already sent" toast when Edit finds the message
  delivered (`session.activity.queued_gone`): no toast on the phone; the
  queue rows simply update.
