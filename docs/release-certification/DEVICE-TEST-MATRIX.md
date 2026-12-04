# Device test matrix (working draft, 2026-11-25)

Only what was actually observed is recorded. Nothing here is a PASS for NFC.

## Build under test (debug, not a release build)
- Source: worktree `C:/isc-r86` at commit f4618a1 (clean checkout, `npm ci` exit 0 on the second attempt; the first attempt failed with a transient ECONNRESET from the npm registry).
- Command: `cd apps/mobile/iSaveCloudApp/android && ./gradlew.bat clean assembleDebug --no-daemon --stacktrace` (JDK 21.0.10, Gradle 9.3.1) -> BUILD SUCCESSFUL in 29m10s, 385 tasks, exit 0.
- Artifact: `apps/mobile/iSaveCloudApp/android/app/build/outputs/apk/debug/app-debug.apk`, 162,866,967 bytes, SHA-256 `b6400eb2dbcd626d3f27c95b94176c69b89ec9c94aa10e01de34548e28ebfe4d`.
- Package `com.isavecloud.mobile`, versionName 1.1.0, versionCode 1, compile/target SDK 36. Signed with the repository debug keystore (not a release signature; certificate fingerprint not recorded yet).
- Manifest (aapt2): `uses-permission android.permission.NFC`; `uses-feature android.hardware.nfc` is **not required**, so phones without NFC can install and use QR.
- Native module: react-native-nfc-manager 4.2.0 is in the build (autolinked; referenced in the gradle log).

## Devices
| Device | OS | NFC hardware as reported by Android | Install | NFC test |
|---|---|---|---|---|
| LG LM-X320 (serial LMX320969df2b0) | Android 10, SDK 29 | **No `android.hardware.nfc` feature and no NFC service registered**; only the legacy `android.sofware.nfc.beam` feature string and the `com.android.nfc` package exist | `adb install -r` Success; `android.permission.NFC` granted | **NOT RUN**: Android itself does not report NFC hardware on this unit, so no tag read/write is possible. The earlier assumption that this model is NFC-capable is not supported by this device. Needs a different NFC-capable phone, or the owner confirming NFC in system settings. |
| Samsung SM-A037U (Galaxy A03s, serial R9TT703HH0Y) | Android 13, SDK 33 | **No NFC feature reported** (`pm list features` has no `android.hardware.nfc`) | `adb install -r` Success (lastUpdateTime 2026-11-25 19:35:54); `android.permission.NFC` granted | **NOT RUN, and cannot be an NFC tag test on this model** (no NFC hardware). QR-fallback / NFC-hidden check: **NOT RUN**: Metro was started from C:/isc-r86 with `adb reverse tcp:8081`, the app was launched, but the phone was asleep behind a secure lock screen (keyguard showing, screenshots black); unlocking needs the owner. |
| Android emulator | - | - | - | NOT RUN |
| Physical iPhone | - | - | - | NOT RUN (iOS NFC not addressed) |

## What is verified for R8.6 without a tag
- Backend: v96 (6 tests) covers the opaque 5-minute single-use token, transport binding (QR code cannot be used as NFC and vice versa), replay/cloned tag, expired, wrong account, consent, no duplicate registration location, NFC paired-scan provenance across reloads.
- Mobile: typecheck clean; NDEF validation, hardware/enabled-state detection and QR fallback are implemented but **not exercised on hardware**; no automated mobile unit tests exist for them.

## Galaxy A03s run, 2026-11-26 (RC JavaScript from commit 02a825e served by Metro to the debug APK built from f4618a1)
- Phone unlocked and awake; `pm list features` still shows **no `android.hardware.nfc`**, so no NFC tag test is possible on this model. **NFC tag test on this device: NOT APPLICABLE / NOT RUN.**
- App launched, bundled (1347 modules) and reached the **Login** screen (read via `uiautomator dump`; screenshots are blank because the app uses a secure window).
- **QR-fallback and NFC-hidden check on the register-device screen: NOT RUN.** It needs a signed-in test account; none was used (the sign-in credentials file and any real account are off limits to the agent). To finish: sign in on the phone with a test account, then the agent drives the register-device screen.
- Not tested on this device: ownership-proof cache removal on logout (needs a sign-in and an attached proof).

## Galaxy A03s run 2, 2026-11-26 (signed in by the owner; JS from commit 5409fcf, debug APK from f4618a1)
- Signed-in Dashboard rendered with the compacted layout (real screenshot; screenshots work while unlocked). Bottom navigation (Dashboard, Devices, Recovery, Family, More) renders with icons and labels. A dev-only LogBox toast ("Open debugger to view warnings") overlays the nav until dismissed; it is a debug-build artifact.
- Quick Actions render as six separate tiles in a 3x2 grid with gaps; no overlap.
- Register Device opens at step 1 of 6 (detected details for this Galaxy A03s). The NFC/QR registration-location controls are on a later step and need a registered device. **Not driven further**: continuing would create a device record on the dev backend and was not requested. **NFC-hidden / QR-fallback check: still NOT RUN.** NFC tag test: NOT APPLICABLE on this hardware (no NFC).
- Not yet run signed in: logout cleanup of cached ownership-proof files.

## Galaxy A03s device-card tile test, 2026-11-26 (signed in, dev API, JS from the commits shown)
Run by a harness that checks the app is in the foreground before every tap and cancels any prompt, so no command was sent. BACKUP was not run (it starts a real backup request).

| Tile | First run (before fixes) | After commit 93e7800 / next |
|---|---|---|
| Ownership | no destination (router sent it back to Devices) | shows "not available in the mobile app yet" |
| Map | opens Recovery Center live map: works | n/a |
| Locate | server 403 STEP_UP_REQUIRED shown as "no permission" | password prompt wired; then server OWNER_REQUIRED (device not enrolled/verified) with an accurate message |
| Lock | same as Locate | "Confirm it's you" password prompt appears (cancelled) |
| Lost Mode | same as Locate | server OWNER_REQUIRED (device not enrolled/verified), accurate message |
| Play Alarm | server 501 (alarm disabled) shown as "unavailable" | accurate message: alarm delivery not certified |
| Protection | opens Settings > Security: works | n/a |
| Enrollment | no destination | "not available in the mobile app yet" |
| Backup | NOT RUN | NOT RUN |
| Notify | no destination | "not available in the mobile app yet" |
| Case | opens Recovery Center (one run showed a network error: transient) | not re-run |
| Transfer | opens the transfer sheet: works (needs two-step verification on the account) | n/a |
| Details | opens Overview/Activity/Commands/Settings: works | n/a |
| Photos | opens the photos sheet: works | n/a |

Known gaps: Locate/Lock/Lost Mode cannot succeed on this phone until it is enrolled and verified (R6 hardware attestation; real Google attestation is NOT RUN). Ownership, Enrollment and Notify have no mobile screen. An earlier harness bug sent about a dozen taps to YouTube/Play Store; nothing was installed.

## Recovery > Device Triggers panel, Galaxy A03s, 2026-11-26 (commit 87856b0)
- The panel renders on the Recovery screen (real screenshot): Select Device, Trigger Action, Save, and a collapsible "Trigger Action Performed" table (Type / Action / File Transfer / Date).
- The ten trigger tiles are no longer on the Devices card (Transfer, Details and Photos remain). Dashboard Locate / Lost Mode shortcuts open Recovery.
- Save with Locate: reached the server, which refused because this device is not enrolled/verified (R7 policy); the panel showed that reason inline; no command was sent. NOT YET VERIFIED on a device: a successful command appearing in the table as "In-Queue" (needs an enrolled, verified device or a seeded test database), and the Notify / Case / Enrollment / Backup paths.
- Table data: server command history (Locate, Lock, Lost Mode, Play Alarm, Backup). Rows for Notify, Case, Protection and Enrollment are kept for the current visit only.

## Recovery Device Triggers: recording and sheets, Galaxy A03s, 2026-11-26 (commit 1a34b7e)
- Verified on the phone (screenshot + screen text): a refused Locate is recorded as `Locate | Failed | Not enrolled`; Ownership, Transfer, Details and Photos open their sheets and are recorded as `Initiated`. The table is built from the server's command history plus a history kept on the phone (cleared at sign-out and before the next sign-in).
- Still NOT verified on a device: a command the server accepts appearing as `In-Queue` (the Galaxy is not enrolled/verified, so Locate/Lock/Lost Mode are refused by the R7 policy; Play Alarm is disabled server-side), and the Notify, Case, Backup and Enrollment actions end to end. Enrollment needs the owner's password (and real attestation) on the phone.

## Recovery > Device Triggers > Locate, Galaxy A03s, 2026-11-26 (commit edaba30)
- Pressing Save on Locate for this phone reads its GPS at that moment, reports it to the account (`/mobile/location/heartbeat`) and shows a "Current location" card (map, coordinates, accuracy, "GPS - just now", Open in Maps) plus a `Locate | Performed | Located now` row. Verified by screenshot on the phone.
- Pressed twice: the second press returned a new fix (38.30856,-76.55570 +-100 m, then 38.30845,-76.55575 +-95 m) and reset the age to "just now": nothing is cached between presses.
- NOT verified on a device: Locate for a different, enrolled device (queued request + "last reported" position from `/devices/:id/location`); only the code path exists.
- An automated two-press script run earlier showed no result (taps landed while the phone slept / the layout had shifted); the manual presses above are the evidence.

## Recovery Device Triggers: automatic display cleanup, Galaxy A03s, 2026-11-26 (commit 2c52b82)
- Rule (unit-checked against the real function): successful results leave the table 10 minutes after they succeed (Notify 5); In-Queue and Failed never clear on their own; Dismiss hides a line only.
- Verified on the phone: on opening Recovery, results that finished hours earlier were already gone and only the refused Locate remained; a new Locate row showed "Performed / clears 9:44", the countdown ticked (8:50 a minute later) and the "+" panel showed "Clears in 8:50"; Dismiss removed the line at once.
- NOT verified on a device: the row actually disappearing when its countdown reaches 0:00 (it was dismissed first), the 5-minute Notify case, and a server command moving from In-Queue to Performed.
- Display-only: rows stay in the phone's history file (cleared at sign-out) and the server keeps its own command history/audit.
- Environment note: the dev API (PM2 `isavecloud-api`) and Metro had stopped between sessions; the API was restored with `pm2 resurrect` at the owner's request.

## More > Activity Log > "Triggered Actions", Galaxy A03s, 2026-11-26 (commit f621f40)
- Verified on the phone (screenshots): the Activity Log page has a **Triggered Actions** table (Type / Action / File Transfer / Date, with "+") listing results cleared from Device Triggers: "9 results cleared from Device Triggers", rows such as `Locate | Performed | Located now`, `Photos | Initiated | Device Photos`, `Transfer | Initiated`. A row's "+" shows "Cleared from Device Triggers. This phone was located just now at 38.30854, -76.55563 (within about 67 m)..." stamped with the time the action happened (1:25:11 PM).
- Entries filed before the table columns were stored were shown by reading their titles (fallback path). NOT verified on a device: an entry filed WITH the stored columns end to end (covered by the server test), and a Failed/warning entry in the table.
- The first load of the page failed once with a network error (the machine was at 100% CPU); Refresh loaded it. The server change that file entries is covered by 6 integration tests against PostgreSQL.

## Activity Log filter pills incl. "Triggered Actions", Galaxy A03s, 2026-11-26 (commit b15edde)
- The pill row is now All, Security, Recovery, Billing, Family, Triggered Actions, and the pills work (before, they were static labels and only "All" was drawn as selected).
- Verified on the phone: **Triggered Actions** highlights, Events shows 9, and only the Triggered Actions table remains (no timeline, no Local Session panel); **Family** highlights, Events 0, "Nothing in this category yet.", table hidden.
- NOT verified on a device: the Security, Recovery and Billing pills (category lists are code: Security = security/privacy/account/settings/warning/lock/auth or any non-info entry; Recovery = device/location/file/recovery/lock/evidence; Billing = billing/plan/subscription).

## Activity Log: category headings and INFO details, Galaxy A03s, 2026-11-26 (commit 1bbab69)
- Under "All" the page now has a heading per category in pill order: Security (with a count), Recovery, Billing, Family, then the Triggered Actions table, then Local Session. Each entry sits under exactly one category (first fit; anything not plain "info" counts as Security); empty categories say "No <category> activity yet.".
- The INFO tag on each entry is tappable (shows a small arrow). Verified on the phone: opening it on a Security entry shows "About Security: ...", "What it means: For your records. Nothing to do." and "Entry type: settings".
- NOT verified on a device: the INFO panel on Recovery, Billing and Family entries (this account has none), and a WARNING entry (explains "Worth a look...").

## Consistent bottom navigation, Galaxy A03s, 2026-11-26 (commit 3b82c89)
- One shared bar (`components/navigation/AppBottomNavigation.tsx`) is used on Dashboard, Devices, Recovery, Family, More and the Storage & Backup page: same five tabs, icons, labels, sizes, colours and dock; the selected tab shows a filled icon. Before, Family and More used a separate light bar with hand-drawn icons, and Dashboard/Devices/Recovery each had their own copy.
- Verified on the phone (screenshots of all five screens): the bar is identical on each; only the highlighted tab changes.
- NOT verified on a device: the Storage & Backup page (it now uses the same dock in place of its floating bar; typechecked only), and the other More sub-pages (Billing, Settings, Support, ...), which sit under the More tab.

