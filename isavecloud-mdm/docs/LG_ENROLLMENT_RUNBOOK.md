# Runbook: enroll one test phone (LG LM-X320) as Android fully managed and certify it

Written for the operator who will hold the phone and the Google account. Status: **not yet performed**. Nothing here has been run against Google or a real fully managed device. The phone named here has been approved by its owner for erasure; do not reuse this runbook for any other phone without the same approval.

Result of a completed run: evidence for **one of four** certification classes (`android-fully-managed`), on **Android 10** only. It does not certify Android work profile, iOS, or newer Android versions.

## 0. Know this before you start

| Fact | Consequence |
|---|---|
| Fully managed enrollment **erases the phone** (QR provisioning only works from the setup screen). | Back up anything you want first. The LG's data, apps and accounts will be gone. |
| The LG runs **Android 10**, security patch Sep 2021. | Google's Lost Mode command is documented for Android 11 and above (**verify in the current Android Management API docs**). Expect Lost Mode steps (S16-S18) to be refused or fail on this phone. Record that as a result; do not weaken the check. Lock, reboot, inventory and retire are expected to work. |
| The platform's hardware-key attestation rejected the LG (`ATTESTATION_CERT_EXPIRED`). | That is the platform's own Lock path and is **separate** from MDM. MDM uses Google's Android Device Policy on the phone, not the iSaveCloud app, so this should not block enrollment. It is still unproven. |
| The web page has **no button to bind a Google enterprise** (the gateway allows the calls, the page never makes them). | Step 2.4 binds it with two API calls from the browser console. Building the button is a separate task. |
| The iSaveCloud mobile app is **not installed** by this enrollment. | Fine for MDM. Do not expect the app on the phone after the reset. |
| Production must not be used. | `CERT_FORBIDDEN_HOSTS` must contain the production host. The harness refuses anything not allow-listed and retyped. |

## 0a. Outcome of the first attempt (2026-12-01) and what it means for the next phone

The LG LM-X320 (Android 10) was erased and reached its setup screens, but **could not be enrolled**: it had no QR scanner behind the six-tap gesture, and its setup flow gave no usable "Add your Google Account" step for the `afw#` token method. Setup finished without enrollment, which closed the window for setup-time provisioning. The Google enterprise, Pub/Sub subscription and tunnel were all working; this was a **device** limitation, not a service one. Nothing was enrolled, so no certification evidence was produced.

Choose the replacement phone for these properties, and record them before any reset:

| Property | Why |
|---|---|
| **Make and exact model**, **Android version** (11 or newer preferred) | Lost Mode is documented for Android 11+ (verify in the current Android Management API docs); the LG's Android 10 could not have passed those steps |
| Has the **six-tap QR scanner** on its welcome screen, or a Google sign-in step that accepts `afw#<token>` | Without one of these there is no setup-time enrollment path |
| Google Play services | Enrollment installs Google's device-policy app from Google Play |
| **No Google account and no screen lock** before the reset | A leftover account triggers Factory Reset Protection |
| Dedicated test phone, backed up | The reset cannot be undone |

## 0b. Owner authorization record

Do not trigger or perform any erase until this is recorded, and the device's ownership and enrollment mode have been checked. Keep the record with the certification report.

> I confirm that I own this device or am authorized to manage it. I understand that a factory reset will erase its local data, and I explicitly approve the reset and enrollment into iSaveCloud MDM.

Record: owner name, date, device make and model, serial (last four characters is enough), Android version, and that the statement above was read and accepted. An instruction to "go ahead" given in a chat is not a substitute for this record. The person performing the reset checks the model number on the device itself first, because more than one phone may be connected to the same computer.

## 1. Prepare the phone (before erasing)

1. Back up photos or files you want. Note the phone is `LMX320969df2b0` (serial for adb).
2. Remove the **Google account** (Settings > Accounts) and any screen lock. A phone reset while a Google account is present asks for that account at setup (Factory Reset Protection) and will block provisioning.
3. Charge above 50% and keep it on USB.
4. Have a Wi-Fi network the phone can join and that can reach the internet.

## 2. Google setup (one time, by the account owner)

Use a **dedicated test Google Cloud project**, not one holding real data.

1. Create a project; note its ID (`ANDROID_GCP_PROJECT_ID`).
2. Enable the **Android Management API** and **Cloud Pub/Sub API**.
3. Create a **service account** with the *Android Management User* role (and create a JSON key). Keep the key out of the repository; it goes to the secret manager in step 3.
4. Create a Pub/Sub **topic** (`projects/<id>/topics/android-management-events`). Grant `android-cloud-policy@system.gserviceaccount.com` the **Pub/Sub Publisher** role on it (Google requires this for enterprise notifications).
5. Create a **push subscription** on that topic: endpoint `https://<STAGING_HOST>/api/mdm/android/events`, authentication enabled with a second service account (`PUBSUB_PUSH_SERVICE_ACCOUNT`), audience equal to that same URL (`PUBSUB_PUSH_AUDIENCE`). The staging host must exist first (section 3) or the subscription cannot validate.

## 3. Staging deployment

Pick one. Either way the URL must be public HTTPS with a valid certificate, reachable by Google and by the phone.

**A. Minimal (one phone, this computer).** Run the existing image and expose it through a tunnel with a stable HTTPS hostname (for example a Cloudflare named tunnel). The tunnel hostname becomes `STAGING_HOST`. Acceptable for a single-device rehearsal; the report must say it was a tunnel to a developer machine, not a real staging environment.

**B. Recommended.** Deploy `isavecloud-mdm:r2-local` (or a rebuilt image) to a managed host (for example Cloud Run) with its own PostgreSQL and Redis, so nothing depends on this computer being on.

Environment for the service (names from `.env.example`; values are secrets and stay out of git):

```
NODE_ENV=production
PUBLIC_MDM_BASE_URL=https://<STAGING_HOST>
APP_BASE_URL=https://<web app origin>          # CORS and the Google signup callback target
DATABASE_URL=...  REDIS_URL=...  JWT_SECRET=<same as the platform API>
MDM_DATA_KEY_REF=...                           # 32-byte data key, from a secret store
ANDROID_GCP_PROJECT_ID=<project id>
ANDROID_SERVICE_ACCOUNT_SECRET_REF=...         # the service account JSON
ANDROID_PUBSUB_TOPIC=projects/<id>/topics/android-management-events
PUBSUB_PUSH_AUDIENCE=https://<STAGING_HOST>/api/mdm/android/events
PUBSUB_PUSH_SERVICE_ACCOUNT=<push-subscription service account email>
```

Notes:
* The platform API and web app must run against the **same database and `JWT_SECRET`**, and the web app's `MDM_SERVICE_URL` must point at the service. With option A that means the developer database; use a throwaway tenant account.
* Production mode refuses to start without a Redis URL and a real data key.
* Check: `GET https://<STAGING_HOST>/api/mdm/health` returns `ok: true`; unauthenticated `GET /api/mdm/devices` is 401.
* Migrations run on container start. Apply them to a staging database only, never to production.

## 4. Bind a Google enterprise to the test account (once)

The enterprise belongs to exactly one tenant (one platform account).

1. Sign in to the web app as the test account and complete a step-up (password + two-step code).
2. In the browser console on the web app: `await (await fetch('/api/mdm/android/enterprise/signup', {method: 'POST'})).json()` returns `{name, url}`. Keep `name` (the `signupUrlName`).
3. Open `url`, sign in with a Google account, and finish Google's enterprise signup. Google redirects to `APP_BASE_URL/devices/managed?android=bound&enterpriseToken=...`. Copy `enterpriseToken` from the address bar.
4. In the console, within a few minutes: `await (await fetch('/api/mdm/android/enterprise/complete', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({signupUrlName: '<name>', enterpriseToken: '<token>'})})).json()`. A second tenant trying the same enterprise is refused.
5. Verify in the database that `mdm.android_enterprise` has one row for the account.

## 5. Enroll the LG

1. Erase the phone: Settings > System > Reset > Factory data reset. (Or hold the key combination for recovery if the menu is unavailable.)
2. On the first setup screen, **tap the same spot six times**; the QR scanner opens (join Wi-Fi when asked). On LG's setup screens the wording and gesture can differ; if the six-tap does not work, use the token method in step 4.
3. In the web app: **Devices > Managed devices > Enroll**, choose **Android**, ownership **Company**, enrollment type **Fully managed**, accept the company-device disclosure, and show the QR code (it expires). **Do not paste or share the QR code or token.**
4. Scan it with the phone. Fallback: at the Google account sign-in screen type `afw#` followed by the enrollment token.
5. Let the phone install Android Device Policy and finish. Expected: the device appears on the Managed devices page, becomes verified from Google's readback (not just "registered"), and shows **Company-owned, Fully managed**.

If the phone does not reach "managed", stop and capture: the setup screen text, the service logs, and `mdm.audit` for the tenant. Do not retry in a loop.

## 6. Certification run

On a machine that can reach the staging host:

```bash
export CERT_ALLOWED_HOSTS=<STAGING_HOST>
export CERT_FORBIDDEN_HOSTS=<production host(s)>
export CERT_ACCESS_TOKEN=<fresh test-account access token>   # or CERT_TOKEN_FILE=<file>
export CERT_REPORT_KEY=<operator-held key>
cd isavecloud-mdm
npm run certify -- --target https://<STAGING_HOST> --confirm-environment <STAGING_HOST> \
  --device-class android-fully-managed --operator "<name>" --device "LG LM-X320, Android 10 (2021-09 patch)" --interactive
```

* A second test account (`CERT_OTHER_ACCESS_TOKEN`) lets step S15 (cross-tenant isolation) run; without it that step is skipped and must be done once across the matrix.
* Erase (S20): add an **approver** (a second tenant member) first. Only then run with `--allow-destructive --erase-phrase "I AM ERASING A TEST DEVICE"`. Do this **last**, because it wipes the phone. The harness checks the request is held for a different approver; it never approves its own erase.
* Operator steps (S04, S06, S17, S19, S21, S23) need you at the phone; answer honestly. A wrong "pass" invalidates the report.
* Expected on Android 10: Lost Mode (S16-S18) may fail as unsupported. Do not edit the test. Keep the failing report as the finding and decide whether Android 11+ is the supported minimum.

Archive `certification/reports/android-fully-managed-<runId>.json` and `.md` with the release record (signed; they are git-ignored).

## 7. Done criteria

* Health green; enterprise bound; device Company-owned, Fully managed, verified.
* Report verdict `PASSED` with no unexplained skipped steps, or `FAILED`/`INCOMPLETE` with the reasons recorded. Failures are results, not reasons to change the harness.
* This closes one of four device classes. The gates in `PRODUCTION_CLOSURE.md` stay open until all four pass, plus ADE, security review, privacy review and operations items.

## 8. Rollback and cleanup

* Remove the device from the web app (**Retire**) or erase the phone again; it returns to an unmanaged state after a factory reset.
* Delete the enterprise in Google (Android Management API) if the test project is retired.
* Revoke or delete the service-account key and the tunnel hostname when done.
* Delete test accounts and the throwaway data. Rotate any secret that was pasted anywhere.

## 9. Still unproven by this runbook

Real Pub/Sub delivery to the service, real policy application, real Android Management API calls in this repository (all tested only against fakes so far), and how the Lock/Lost Mode mappings behave on hardware.
