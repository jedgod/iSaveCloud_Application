# USB agent (desktop)

Lets the **Register device** page notice a phone plugged into this computer and fill in its details (brand, model, Android version, serial, storage, and the IMEI where Android lets the computer read it).

```
npm run usb-agent            # from the repo root; listens on http://127.0.0.1:4555
```

Needs Android platform-tools (`adb`) on the PATH (or `ADB_PATH`, `ANDROID_HOME`), USB debugging on, and the computer authorised on the phone.

## Safety
- **Read-only.** It reads device properties only. It installs nothing, copies no files, changes nothing and stores nothing.
- **Local only.** It binds to `127.0.0.1`, checks the `Host` header (DNS rebinding) and answers only the iSaveCloud web origin (`http://localhost:3810`; add others with `USB_AGENT_ORIGINS`).
- A serial is validated before use and is passed to `adb` as an argument, never to a shell.

## What it can and cannot fill in
| Field | Source |
|---|---|
| Brand, model, model number, OS version, serial, security patch | `getprop` |
| Storage | the data partition size, rounded up to the marketed capacity (a "32 GB" phone shows ~16-25 GB) |
| IMEI | `service call iphonesubinfo` — works on **Android 10 and older** on most phones. Newer Android hides it from the computer; the page then asks the owner to dial `*#06#` and type it. |
| Colour | not available over USB; entered by hand |

Endpoints: `GET /health`, `GET /devices`, `GET /device-detect[?serial=...]`. Tests: `node --test apps/device-agent/desktop-usb/usb-agent.test.mjs`.
