# Security

The Gentle Shell app (this repository) is the machine owner's client. It can do on a machine what
its owner can do there through `gentle-shell-server`, and nothing the server
does not already allow. This page says what that is, how the app contains
content it does not trust, and what is known to remain.

## Security in one table

| Question | Answer |
| --- | --- |
| Who can connect? | Decided by the server, not the app. Over the tailnet, `gentle-shell-server` lets in the Tailscale user who owns the machine (from an untagged device); the phone signs in to Tailscale as that user. Over pairing, the server lets in devices its owner confirmed on the machine, and only the owner revokes them. |
| What can the app do on a machine? | What the owner can do through the server: list, open, attach and close sessions, send prompts, answer questions and approvals, use a terminal, list and read files (`fs_list`, `fs_read`), read Engram (`engram`), run git reads through `exec`, manage bots (`bot_*`), read the host's machine list (`machines`). |
| What does it never do? | Run anything that changes the machine on its own. `exec` never goes through a shell and takes only argv arrays from three closed lists: read-only git commands, the music player's status and actions, and Gentle Shell's own upgrade or update. The app reads git and the player's status by itself; the player's actions and the updates run only when the person asks. A composer line starting with `!` (sent as the session's `bash` command, as on the desktop) and the terminal run only what the person typed. No file writes, no git writes. |
| How is untrusted content contained? | Three WebViews show content the app does not trust: HTML drawn by an agent, the remote terminal and the in-app browser (see The WebViews). The first two load one inline document under a strict Content-Security-Policy and refuse every navigation after the first load. On Android a patched `react-native-webview` fails closed, ignores downloads, and denies camera, microphone and location. A terminal link opens only after a sheet shows its host and full URL. |
| When is the microphone on? | Only while the person dictates in the composer: a tap on its mic (or Ctrl+Shift+Space / ⌃⇧Space with a hardware keyboard) starts it, and it stops on the next tap, after 5 minutes, on cancel, when the composer goes away and when the app goes to the background. Permission is asked on the first dictation, never before. See Dictation below. |
| What is stored on the phone? | In app storage (AsyncStorage): the machine list (paired machines with their pinned key fingerprint), the open tabs, unsent drafts per session, the appearance, the voice settings and which voice model is selected. Voice models the person downloaded, in private storage out of device backups (see Dictation). The pairing identity key in private storage, out of device backups (see below). No passwords or tokens. |
| Encryption | WireGuard through Tailscale, or TLS 1.3 with raw Ed25519 keys for paired machines. Web Push messages are end-to-end encrypted to the app's own keys (RFC 8291) and decrypted on the phone. |

## Permissions

What the app asks the system for, and why. Everything else the libraries
would add is blocked in `app.json` (`android.blockedPermissions`, checked
by `src/notifications/__tests__/appConfig.test.ts`), and no remote-push
entitlement or receiver is built in (`plugins/withoutRemotePush.js`).

| Permission | Platforms | Asked | For |
| --- | --- | --- | --- |
| Camera (`CAMERA`, `NSCameraUsageDescription`) | Android, iOS | When the person opens Scan a QR code | Scanning a machine's QR code or pairing link. The camera plugin is built without the microphone. |
| Record audio (`RECORD_AUDIO`, `NSMicrophoneUsageDescription`) | Android, iOS | On the first dictation with a voice model | Dictation only (see below). |
| Notifications (`POST_NOTIFICATIONS` on Android 13+, the iOS notification prompt) | Android, iOS | When the person turns on notifications or live updates | Local notifications from session state, push messages over UnifiedPush, the Android live updates. |
| Promoted notifications (`POST_PROMOTED_NOTIFICATIONS`) | Android 16+ | Never: a normal permission, granted at install | Lets the one live update for the working agents show as a promoted Live Update with its status chip. |
| Photos (`NSPhotoLibraryUsageDescription`) | iOS | When the person picks images to attach | Attaching images to a message; Android's picker needs no permission. |

The Live Activity on iOS needs no permission or entitlement (no push, no
app group).

## Live updates and their actions

| Topic | Rule |
| --- | --- |
| On a locked screen | The Android live update shows only its state (private visibility with a public version); the session's text shows after unlock. |
| Approve / Deny / Answer | Nothing is answered by itself. A notification action opens the app on the session with the answer prefilled; Approve needs the phone unlocked; a stored answer is single-use, kept 5 minutes, and taken only for its own question. |
| iOS | The Live Activity has no buttons: its tap opens the session, where the question shows ([why](../modules/gentle-live-activity/README.md#why-no-approve--deny-buttons)). |
| Widget | Draws what the live updates keep; it reaches no network. |

## Pairing without Tailscale

`modules/gentle-shell-mobile-relay/rust/ffi/src/paired.rs`, on `pi-rpc`'s `remote` module.

| Topic | Rule |
| --- | --- |
| Link | `gentle-shell://pair?v=1&host&port&code&fp` is an access token while valid: never logged, never repeated in errors, kept only until Pair or Cancel; a link whose host key differs is refused before pairing. |
| Confirmation | The phone shows six digits; the machine's owner confirms them on the desktop. |
| Reconnect | Only the key whose fingerprint was pinned at pairing is accepted. |
| Device key | An Ed25519 key in the app's private storage (owner-only file), excluded from backups (Android `no_backup`, iOS `NSURLIsExcludedFromBackupKey`). Only its public parts cross the bridge. |

Not yet: sealing the key with the Android Keystore or the iOS Keychain
(`pi-rpc` loads an identity only from a file); pairing not yet run against
a LAN host on a device.

## Dictation

`src/voice`, only on a voice model the person downloaded in Settings ›
General › Voice models (`modules/gentle-recorder` records, `whisper.rn`
transcribes on the phone). The app uses no speech service of the phone.

| Topic | Rule |
| --- | --- |
| Microphone | On only while dictating (see the table above). The app asks for `RECORD_AUDIO` on Android and has `NSMicrophoneUsageDescription` on iOS for this alone. Without a usable model the mic opens the Voice models page and asks for nothing. If the app is in the background when the permission is answered, nothing records. |
| Leaving the phone | Never. Recording and transcription both happen on the phone; no audio goes to a speech service, to the machine or anywhere else. |
| To the machine | Nothing while dictating: the text is written into the draft and goes to the agent only when the person sends it. |
| Recording | One temporary WAV file in the app's private cache, at most 5 minutes long, deleted when it is transcribed, when dictation is cancelled, when the composer goes away and when it fails. Leaving the app stops the microphone at once and keeps the file only until the person comes back, when it is transcribed into the draft and deleted. One left by a crash or a killed app is deleted before the next recording. The text is a draft like typed text. |
| Model downloads | Only on a tap on Download or Retry, over HTTPS from huggingface.co (which may redirect to its own file hosts), at a pinned revision (`src/voice/models/catalog.ts`). The request carries no audio and no text. A file is installed only when its size and SHA-256 match the catalogue; otherwise it is deleted. |
| Model storage | The app's private storage, out of device backups (Android `no_backup`, iOS excluded from backup). Deleting a model in Settings removes its file. |

## Git reads

The Git screens (`src/git/commands.ts`) build each command as an
argv array that starts with `git -c core.fsmonitor=false`. Diffs also pass
`--no-ext-diff`, `--no-textconv`, `--no-optional-locks` and
`diff.autoRefreshIndex=false`, so a repository's configuration cannot start
an external diff, a textconv program or a filesystem monitor. Output cut short
by the server is never parsed as complete. Only reads are built: status,
diff, branch, for-each-ref and log.

## The WebViews

| WebView | Where | Policy |
| --- | --- | --- |
| Agent HTML (`gentle_ui` html surfaces) | `src/ui/SandboxedHtml.tsx`, `src/genui/kinds/HtmlView.tsx` | `default-src 'none'`; inline scripts and styles; images and media from `data:`/`blob:`; `connect-src`, `frame-src`, `form-action`, `base-uri` all `'none'`. No file access or storage. |
| Terminal | `src/terminal` | The same policy (images `data:` only), xterm.js bundled into the page, no CDN. Links go through the confirmation sheet. |
| Browser | `src/browser` | http(s) pages only, no bridge to the app; agent canvases must be loopback URLs; the agent-pages tray and URL length are capped. Plain http is allowed only in WebViews on iOS. |

The agent HTML and terminal WebViews refuse every navigation after the
first load in `onShouldStartLoadWithRequest`.

### The `react-native-webview` patch

`patches/react-native-webview@14.0.1.patch`, applied by pnpm on
install and guarded by two tests (`src/ui/__tests__/webviewPatch.test.ts`,
`src/terminal/__tests__/webviewGeolocation.test.ts`). Android only. Its four
changes:

| Hunk | File | Upstream | Patched |
| --- | --- | --- | --- |
| Navigation fails closed | `RNCWebViewClient.java` | If JavaScript did not answer a navigation within 250 ms (or the wait was interrupted), the page loaded. | It is refused (`return true`). |
| No downloads | `RNCWebViewManagerImpl.kt` | A `DownloadListener` saved whatever a page started downloading into the public Downloads folder, with the page's cookies; JavaScript could not refuse it. | The listener is removed; WebView ignores downloads. |
| Permissions denied | `RNCWebChromeClient.java` | Camera or microphone was granted at once when the app held that Android permission. | `request.deny()` for every request. |
| Geolocation denied | `RNCWebChromeClient.java` | Location was granted at once when the app held `ACCESS_FINE_LOCATION`. | `callback.invoke(origin, false, false)`: denied, not remembered. |

The details, and how to carry the patch to a new version, are in
[`patches/README.md`](../patches/README.md).

### Link confirmation

A tap on a terminal link (for example an OSC 8 hyperlink) never opens a
browser directly. A sheet asks "Open this link?" and shows the host above the
full URL; it appears above the soft keyboard. Links are refused, with the
reason, when they contain characters other than plain ASCII, when the host is
a punycode (`xn--`) name that could imitate another, when the host is a number
the system would read as a different address than the one shown (only a plain
`a.b.c.d` opens), or when they are longer than 2048 characters
(`src/terminal/ui/LinkSheet.tsx`).

## Residual risks

Known and recorded; not fixed yet.

| Risk | Why it remains |
| --- | --- |
| Git reads on an untrusted repository can still run its `filter.*.clean` programs. | Same as the desktop: git can run a repository's configured clean filter. |
| The untracked-file diff assumes a Unix host. | Not built for Windows hosts. |
| WebRTC and DNS prefetch are not closed by the page policy. | Same as the desktop; CSP does not cover them. |
| Loopback and private-network links open after confirmation, and the sheet does not say they are local. | Recorded after verification; not changed yet. |
| An accepted IPv6 host is shown as written, not in its canonical form. | Same address; display only. |
| A line with whitespace before `!` still runs as a command. | Same as the desktop. |
| Restoring focus makes the terminal send a focus report to a shell that asked for one. | xterm.js behavior. |
| On iOS, the WebView protections (geolocation, media capture) are not checked. | The `react-native-webview` patch is Android only. |
| The pairing key is not sealed by the Keystore or Keychain. | `pi-rpc` loads an identity only from a file. |

## Third-party content

The terminal bundles Symbols Nerd Font Mono 3.5.1, whose icon sets come under
several licenses (CC BY 4.0, OFL 1.1, Apache 2.0, MIT, and one set its
upstream README lists as "unlicensed"):
[`assets/terminal/README.nerd-fonts.md`](../assets/terminal/README.nerd-fonts.md).
The app lists every bundled notice in Settings › About.

## Reporting a problem

Do not post a vulnerability anywhere public. Follow
[`SECURITY.md`](../SECURITY.md): GitHub's private vulnerability reporting.
Say what is affected, how to reproduce
it, and which build (commit) you ran.

A problem in `gentle-shell-server` itself belongs to the
[Gentle Shell Desktop](https://github.com/Gentleman-Programming/gentle-shell-gpui)
project and its own security policy.
