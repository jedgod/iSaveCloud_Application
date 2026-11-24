# Location privacy controls — draft for legal and security review

**This is an engineering inventory, not a privacy policy and not legal advice.** It says what the software does today, what it does not do,
and what needs a decision. Retention periods, consent wording, lawful basis, regional rules (for example GDPR/UK GDPR, CCPA/CPRA, and rules on
tracking another person) and law-enforcement handling must be decided by counsel. Nothing here has been reviewed by counsel.

## What an authenticated report means
A location report is the device's own claim about where it is, delivered over an authenticated (and, for enrolled devices, hardware-key-signed)
channel. It is **not proof of physical location**: GPS can be spoofed on a rooted or developer-mode phone, and a signature proves which app
instance sent a report, not where the phone was. The product must not describe reports as guaranteed or forensic-grade location proof.

## Controls inventory
| Requirement | State today | Notes / decision needed |
|---|---|---|
| Explicit location permission and transparent collection settings | **Partly.** The phone's OS permission gates collection; a denied permission means no report is sent and the maps show "No location yet" (nothing is invented). | No in-app screen explains what is collected, how often, who can see it or for how long. Needs product + legal wording. Consent records exist in the schema (`consent_records`) but are not tied to location collection. |
| Configurable retention | **Implemented, opt-in.** `LOCATION_RETENTION_DAYS` runs a daily purge of `device_locations` older than the limit. | Off by default (nothing is deleted until set). Counsel must choose the period(s). Backups are not purged by this. |
| Restricted access to historical movement | **Owner-scoped.** Location and timeline endpoints return only the signed-in owner's devices; another account gets 404/empty (tested). | Staff/administrator access to a customer's movement history has **not** been reviewed here; it needs an explicit policy, a justification step and audit before use. |
| Audited access to recovery evidence | **Partly.** Location reports, suspicious-movement flags and ownership-dispute actions are written to the device audit log (and the R7 hash-chained audit when installed). | Reads of location history and evidence exports are **not** all audited. Needs a decision on what counts as an auditable read. |
| Protection against unauthorized tracking | **Implemented in the API layer.** A report is accepted only for a device the caller owns; every reporting route requires the device's R6 signature when the device is enrolled (always, in `required` mode); replayed and tampered requests are rejected; live streams end when the session is revoked and are capped per account. | Not verified with real devices. This protects against another *account* tracking a device; it cannot stop someone with the owner's password/session, or a person who physically controls the phone. Covert tracking of another person's phone is a legal as well as a technical question. |
| Location-sharing revocation | **Not applicable / not implemented.** There is no feature that shares a device's location with another person. | If one is added it needs per-recipient consent, expiry and one-step revocation. |
| Legal-hold exceptions with documented authorization | **Not implemented.** The only exception is mechanical: the purge never deletes positions inside the window of a recovery case that is still open. | A legal hold needs a documented authorization, who may place/lift it, and its own audit trail. |
| Distinguish current, last known, unavailable, suspicious | **Implemented in the API and maps.** `freshness` is `recent` (15 minutes or less), `stale`, or `unavailable`; a physically implausible jump is stored with `suspicious = true`, audited as a WARNING and labelled on the maps. Stale markers are dimmed; accuracy radius is drawn when the device reported one. | Thresholds (15 minutes, 1200 km/h) are engineering defaults, not policy. "Suspicious" is a heuristic and is wrong in both directions. |

## Data held (for the record of processing)
`device_locations`: owner id, device id, latitude, longitude, optional address/city/region/country, accuracy, battery, network type, source
(`MOBILE_REALTIME`, `DEVICE_AGENT`, `DEVICE_HEARTBEAT`, `RECOVERY_REPORT`, `PANEL`), a `suspicious` flag, and the device's capture time.
Older data also exists in `device_heartbeats` (GPS in heartbeats) and `recovery_location_points` (case points); these are read but no longer
written for new reports.

## Questions for counsel
1. Retention period(s) for routine history versus an open or closed recovery case; whether recovery evidence has a separate period.
2. Lawful basis and consent text for background location collection on each platform; what the in-app disclosure must say.
3. Whether staff may ever view a customer's movement history, and under what approval.
4. Handling of police requests and of a claimed-ownership dispute (the dispute workflow freezes remote commands but does not transfer ownership).
5. Rules for devices used by minors or shared by more than one person.
6. Cross-border storage of location data and processor agreements (database, map-tile provider requests carry the viewer's IP and map area).
