# Platform and ownership matrix

| Capability | iOS/iPadOS personal | iOS/iPadOS supervised company | Android personally owned work profile | Android fully managed company |
|---|---|---|---|---|
| Enrollment | Apple User Enrollment / supported BYOD enrollment | Automated Device Enrollment / Device Enrollment | Android Enterprise work profile | QR/zero-touch/other approved provisioning |
| Work data separation | Strong managed-data boundaries | Organization-wide management | Work profile boundary | Whole-device management |
| Device lock | Limited; do not assume MDM remote lock | Supported where command/OS permits | Work-profile controls; whole-device lock is not generally equivalent | Supported policy/command capabilities vary |
| Lost Mode location | Not generally available as supervised Lost Mode | Supported Lost Mode workflow | Depends on Android Enterprise ownership and API capabilities | Supported location features subject to API and policy |
| Wipe | Selective corporate data removal where supported | Full erase where supported | Remove work profile | Full device wipe where authorized |
| App management | Managed apps and work-data controls | Managed apps | Managed Google Play work apps | Managed Google Play apps |

Always query the live provider/device capability and OS version before showing an action. Never infer capability from platform alone.

## How the product enforces this matrix

The table above is implemented as code (`src/mdm/domain/capabilities.ts`, `command-catalog.ts`) and tested; the dashboard reads the result per device instead of guessing from the platform name.

| Rule | Enforced as |
|---|---|
| Personal devices never get device-wide control | `blocked_byod` for lock, Lost Mode, restart, erase, sound; database `CHECK` forbids a supervised personal device |
| Company Apple devices need **supervision** for Lost Mode, restart and erase | `isSupervised` is set only from the device's own `DeviceInformation` answer |
| Company Android devices need **Device Owner** | `managementMode` read back from the Android Management API, and the ownership claimed at enrollment must match what the device reports |
| Nothing beyond inventory until management is verified | enrollment state must be `OWNER_VERIFIED` or later; `DEGRADED`/`REVOKED` offer nothing |
| Stale state is not trusted | high-impact actions need state verified within 24 hours; `DeviceInformation` refreshes it |
| Unsupported platform actions are not offered | e.g. Play Lost Mode Sound is Apple-only |
| Wipe on BYOD | "Remove work data" only (`RemoveProfile` on Apple, work-profile removal on Android) |

Not claimed anywhere in the product: that a factory-reset restriction, uninstall protection or FRP makes a device theft-proof.
