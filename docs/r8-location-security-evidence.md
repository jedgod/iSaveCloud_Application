# R8 — Location security and map integration: evidence report

Status: **implemented and tested against disposable databases, a clean Android build, and a headless browser with mocked data. The Android app has NOT been run end to end on an emulator or a physical phone. Production remains NO-GO. Nothing here has been pushed, merged, migrated in production, deployed or restarted.**

## Summary of the work
| Area | Result |
|---|---|
| Dependency fix (dedicated commit `44ec119`) | `expo` 57.0.33 is declared at the workspace root, so it hoists beside `expo-notifications`. The Android build no longer needs `NODE_PATH`. |
| One location service | Five writers (phone app, device agent, heartbeat GPS, recovery report, manual entry) now go through `services/location-records.js` into the single table `device_locations`. |
| R6 signing everywhere | The manual-entry and recovery-report routes, which sit outside `/device-agent`, now use the same R6 enforcement, so a bare user session cannot post a position for an enrolled device (and, with `R6_AGENT_SIGNING=required`, for any device). |
| Ownership | A report is accepted only for a device the caller owns (the agent route used to look the device up by id alone). |
| Ordering and integrity | Device capture time honoured; late/offline reports never overwrite a newer position or move live markers; future clock clamped; 30-day limit; implausible jumps stored with `suspicious = true`, audited and labelled. 0,0 is accepted as a valid place. |
| Live streams | End within ~30 s of session revocation or token expiry (fail closed); 10 streams per account; unauthenticated refused. |
| Maps | Dashboard, My Devices and Recovery read the same table: no fabricated coordinates or accuracy, escaped popups, freshness (recent / stale / unavailable) and suspicious labels, accuracy radius, OpenStreetMap attribution. |
| Retention | Opt-in `LOCATION_RETENTION_DAYS` purge; never deletes positions inside an open recovery case. |
| Privacy | `docs/location-privacy-controls.md` — draft inventory for legal review. |

## Dependency and build evidence (commit `44ec119`)
Cause: the lockfile nested `expo` (and 92 packages) under `apps/mobile/iSaveCloudApp` while `expo-notifications` and `react-native` were hoisted to the root, so the root `expo-notifications` config plugin could not resolve `expo/config-plugins` (`:expo-constants:createExpoConfig` failed on a clean install).
Fix: `"expo": "57.0.33"` (same pin as the mobile workspace) in the root `devDependencies`; lockfile regenerated with `npm install --package-lock-only`. Expo SDK and React Native unchanged (expo 57.0.33, react-native 0.86.3, expo-modules-core unchanged). Patch-level moves inside existing `~57.0.x` ranges: expo-asset, expo-constants 57.0.24 → 57.0.25, @expo/cli 57.0.34 → 57.0.35, @expo/config, @expo/router-server, @expo/fingerprint, a few `@babel/*` patches, node-forge 1.4.3 → 1.4.4 (26 packages in all).

| Acceptance criterion | Result |
|---|---|
| Clean `npm ci` succeeds | **Yes** — fresh worktree `C:\r82` at `44ec119`: 1708 packages, 41 min, rc 0. |
| `expo` resolves from `expo-notifications`; no nested copy | **Yes** (checked: `node_modules/expo` 57.0.33, `expo/config-plugins` resolves, nested copy absent). |
| `assembleDebug` succeeds without `NODE_PATH` | **Yes** — 339 of 339 tasks, 34 min 33 s, `NODE_PATH` unset; `:expo-constants:createExpoConfig` passed. APK 161,834,619 bytes, SHA-256 `2c2c3e382a2510c6e3af9ba120ab6ac7412e5c15540ffbeda59ec575971d5ce8`, unsigned debug build. The dex contains `DeviceControlModule`, `SecurityScanner`, `LostModeActivity` and the Expo notifications classes. |
| Expo notifications remain functional | **Build level only**: the classes are packaged and the plugin resolves. Push delivery was **not** exercised. |
| Mobile typecheck | **Pass** (`tsc --noEmit`, clean tree). |
| No incompatible Expo/React Native versions | **Yes** per the lockfile comparison above. |

## Server-side evidence
| Suite | Result |
|---|---|
| `v89-location-consolidation` (heartbeat GPS, manual entry, recovery report, one authoritative table, three consistent reads, suspicious flag on all reads, legacy recovery points still shown) | 12/12 |
| `v88-location-security` (ownership, shared validation, out-of-order, offline time, clock clamp, jump flag + audit, freshness, retention incl. open-case protection, stream auth/revocation/cap, recovery case authorization) | 17/17 |
| `v87-map-locations` | 5/5 |
| `v86-r6-completion` incl. new "every location-reporting route honours R6 signatures": bare session refused on all five routes for an enrolled device; valid signed report accepted and a replay refused; invalid and swapped-body signatures refused; another account's key refused; revoked and never-enrolled devices refused on every route in `required` mode | passes (part of the full run) |
| Full API suite (`jest.scratch.config.js`, all suites, scratch databases, after the last code change) | **40 suites, 655 tests passed** |
| Web `tsc --noEmit` | pass |
| Headless Edge, desktop and phone sizes, three maps, mocked API data | 30/30 (markers, 0,0 plotted, attribution, escaped popup/tooltip with an injected `<img onerror>` name, injected script did not run, accuracy circles, stale marker dimmed, no overflow, no page errors) |

R6 evidence in these tests is **synthetic** (throw-away chains and keys): it proves the server logic, not genuine hardware attestation.

## Scenario matrix from the certification request
| Scenario | State | Where evidenced |
|---|---|---|
| Location permission granted → valid position recorded | **Not tested on a device** | needs emulator/phone |
| Permission denied → unavailable, no fabricated marker | Server and UI **tested** (a missing/invalid coordinate is refused; devices with no position get no marker); the app's behaviour when the OS denies permission **not tested** | v88/v89, browser harness |
| Device offline → last known clearly identified | Server/UI **tested** (stale freshness, dimmed marker, "Stale" label); a real offline phone **not tested** | v88, browser harness |
| Reconnect → reporting resumes | **Not tested on a device**; the server accepts delayed reports at capture time (v88) | — |
| Delayed report does not overwrite newer position | **Tested** | v88, v89 |
| Recovery reload keeps history | **Tested** (database) | v87, v89 |
| Invalid device signature rejected | **Tested** (synthetic key) | v86 |
| Replayed request rejected | **Tested** (synthetic key) | v86 |
| Revoked device key rejected | **Tested in `required` mode.** In the default `enrolled` mode a device whose key was revoked behaves as unenrolled and may report with a bare session — set `R6_AGENT_SIGNING=required` before production | v86 |
| Cross-account access prevented | **Tested** | v86, v87, v88, v89 |
| All three maps show consistent latest coordinates | API **tested** (identical coordinates on all three reads from all five sources); browser run used mocked data, not a real login | v87, v89, browser harness |
| Session revoked → live access ends | **Tested** | v88 |

## Emulator attempt (not completed)
Done: an isolated API (disposable PostgreSQL database, dedicated test account with a random password, port 4181, never the real database) came up and the account logged in; the Medium_Phone emulator booted; the debug APK installed and launched.
Stopped: the emulator's launcher and System UI stopped responding under software rendering while Metro spent ~20 minutes on a cold bundle that never finished. No application flow ran. I shut down only the processes I started and dropped the scratch database.
Findings worth keeping:
- The debug app on an emulator loads JavaScript from `10.0.2.2:8081` by default. On this machine that port is another Metro that serves the project's default API port (4101), so the emulator would have used the existing API, not the isolated one. The test pointed the app at its own Metro through the app's `debug_http_host` setting.
- Port 4101, the app's default API port in development, was already in use by another process.
- A physical Android phone (Samsung SM-A037U) was connected by USB during the work. It was **not** used or modified (its installed build dates from 2026-08-02).
Next time: run the emulator with hardware acceleration and nothing else heavy running, pre-warm Metro (or build with the JavaScript bundled), and drive login and device registration with the isolated API.

## Not verified / open
- **Physical Android certification (mandatory before certification):** hardware-backed key attestation, location permission flows, offline queue, reconnection, background reporting, Lost Mode — none verified on a real phone. A phone is connected to this machine; physical testing was outside the approved scope for this pass and needs explicit go-ahead.
- iOS: no project built; App Attest unverified.
- Real KMS, real Google/Apple trust anchors, Play Integrity — never exercised.
- Authenticated browser tests against a running backend were **not** done (the browser run used mocked responses).
- Staff/administrator access to location history is not reviewed or restricted beyond owner scoping.
- Reads of location history and evidence exports are not all audited.
- Suspicious-movement rule is a fixed-threshold heuristic; it misses slow spoofing and can flag legitimate fast travel.
- Legal hold, consent screens, retention periods and the privacy text need counsel (`docs/location-privacy-controls.md`).
- Legacy `device_heartbeats` GPS and `recovery_location_points` are still read (heartbeat GPS only as a fallback for devices with no location records); no data migration or backfill was run.
- `device_locations` gained a `suspicious` column through the same code-level schema ensure the table already used; there is no separate migration file, and nothing was applied to production.
- No independent security review, no clean CI run on GitHub, no production schema fingerprint.
- The location stream relies on the web proxy attaching the bearer token (EventSource cannot send headers).
