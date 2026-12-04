# R8.1 — Unified location security: evidence report

Status: **implemented and tested against a disposable database and in a headless browser with mocked data. Not verified on a physical phone. Production remains NO-GO. Nothing here has been pushed or deployed.**

## What changed
| Area | Before | Now |
|---|---|---|
| Who may report a position | `/device-agent/location-heartbeat` looked the device up by id only: any signed-in account could post positions for another account's device and have them appear on the owner's maps. | The device must belong to the caller (404 otherwise), on both channels. |
| Validation | Two endpoints, two sets of rules (`Number()` of null/`''` became 0). | One validator (`services/location-records.js`): coordinates must be present, numeric and in range. **0,0 is accepted** (it is a real place); only a missing/non-numeric coordinate is "unavailable". |
| Ordering | Every report was stamped with server time, so an older report arriving late overwrote a newer position. | The device's capture time is honoured (`recordedAt`/`capturedAt`/`timestamp`). Offline reports are stored when taken; an older report is kept as history but does not move the latest position or live markers. |
| Clocks | n/a | A capture time more than 5 minutes in the future is clamped to now; older than 30 days is refused. |
| Suspicious movement | none | An implied speed over 1200 km/h between consecutive reports (ignoring jitter under 1 km) is stored, flagged in the response, and written to the device audit log as `LOCATION_SUSPICIOUS_MOVEMENT` (WARNING). It is a signal, not proof: it does not block the report. |
| Freshness | none | `recent` (≤ 15 min), `stale`, `unavailable` in the API; stale markers are dimmed and labelled in every map. |
| Accuracy | invented 8 m default | Shown only when the device reported one; an uncertainty circle is drawn on the My Devices (selected device) and Recovery (latest point) maps. |
| One source of truth | Dashboard read heartbeat GPS, My Devices read `device_locations`, Recovery read a table the phone never wrote. | Dashboard and the live stream use the newest of both sources; Recovery merges the device's reported positions since the case opened. |
| Live stream | `requireAuth` at connect only. | Also: ends within 30 s of the session being revoked or the access token expiring (`session-ended` event; fails closed if the check cannot run); at most 10 streams per account. Applies to `/devices/location/stream` and `/events`. |
| Retention | none | Opt-in daily purge (`LOCATION_RETENTION_DAYS`) of positions older than the limit, except positions inside an **open** recovery case. Nothing is deleted unless the variable is set. |
| Popups | device names/addresses rendered as HTML (stored XSS). | Escaped (`lib/map-utils.ts`). |
| Dashboard map | invented coordinates and health for devices with no position. | Only devices with a real position are plotted. |

## Evidence
| Check | Result |
|---|---|
| `v87-map-locations` (consistency, 0,0 kept, out-of-range dropped, cross-account isolation, recovery persistence) | 5/5 |
| `v88-location-security` (ownership on both channels, shared validation, out-of-order, offline time, clock clamp, suspicious jump + audit, freshness, retention incl. open-case protection, unauthenticated stream 401 and `userId` query ignored, per-account delivery, older report does not move marker, revoked session closes an open stream, revoked session refused, stream cap, recovery case authorization) | 17/17 |
| `v82-recovery-authorization` after the recovery endpoint change | 52/52 |
| Headless Edge, desktop 1440x900 and phone 390x844, three maps with mocked API data (markers, 0,0 plotted, attribution, escaped popup/tooltip with an injected `<img onerror>` name, injected script did not run, accuracy circles, stale marker dimmed, no horizontal overflow, recovery header, no page errors) | 30/30 |
| Web `tsc --noEmit` | pass |
| Android `assembleDebug` from `C:\isc-r6` (clean `npm ci`, commit 86bff07) | **succeeded** (28 min, 2 workers); APK 162 MB, SHA-256 `f806ed60291975471b9a9f6f0fb7f1a1efe3f50df25d37a0a50ab72b5aebb025`; the dex contains `DeviceControlModule`, `SecurityScanner`, `LostModeActivity`. The APK is **unsigned debug**, built from 86bff07 (before the map changes, which are server/web only). |
| Full API suite (`jest.scratch.config.js`, all suites, scratch databases) | **39 suites, 638 tests passed** |

### Build notes
- The first Gradle failure was not path length: the hoisted root `expo-notifications` plugin cannot resolve `expo`, which npm installs only under `apps/mobile/iSaveCloudApp/node_modules`. The build passed with `NODE_PATH` pointing there. **Repo fix still needed** (e.g. declare `expo` so it hoists, which changes the lockfile).
- A second failure ("Failed to run Gradle Worker Daemon ... machine is extremely loaded") came from running tests at the same time; it passed with `--max-workers=2` and nothing else running.

## Not verified (open)
- **No physical phone, no emulator run.** Location permission denial, offline queueing, reconnection and a real phone's coordinates appearing on all three maps are untested. A debug APK now exists to test with.
- Browser tests used mocked API data and the real map components; they did not log in or use the real backend.
- The suspicious-movement rule is a heuristic with a fixed threshold; it will not catch a slow, plausible spoof.
- Both ingest endpoints share one service, but the older `device_heartbeats` GPS path and `POST /recovery/locations` still write separately; they should be folded into the same service.
- R6 signed requests are enforced on `/mobile/location/*` and `/device-agent/*` per `R6_AGENT_SIGNING` (default `enrolled`: enrolled devices must sign; unenrolled still pass). Set `required` before production. Not re-tested with real device keys.
- Retention periods, consent and evidence-handling text need legal/privacy review; the 90-day figure used in tests is not a recommendation.
- Stream authentication relies on the web proxy attaching the bearer token (EventSource cannot send headers); direct browser-to-API streams would be refused with 401.
- Independent security review has not happened.
