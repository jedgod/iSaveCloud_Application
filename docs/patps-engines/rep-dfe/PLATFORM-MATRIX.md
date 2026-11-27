# Platform integration matrix

| Platform | Real-time monitoring integration | Full-disk encryption posture |
|---|---|---|
| Windows 10/11 | Signed Windows service or supported EDR integration; process, service, event and file-integrity telemetry | BitLocker status via manage-bde/PowerShell or MDM compliance |
| macOS | Signed/notarized Endpoint Security client with required Apple entitlements and user/MDM approvals | FileVault status via `fdesetup status` or MDM |
| Linux | Least-privilege system service; audit/eBPF or supported EDR sensor with explicit scope | LUKS/dm-crypt mapping and cryptsetup status |
| Android | Android Enterprise agent/managed profile and approved APIs; no unrestricted process inspection | Android File-Based Encryption is OS-managed; collect supported device security posture |
| iOS/iPadOS | Supervised MDM and Apple security posture signals; app sandbox limits general process monitoring | Apple Data Protection is OS-managed; collect MDM/device compliance evidence |

Do not promise identical telemetry or controls across operating systems. Capabilities depend on OS
version, hardware, management mode, entitlements and user consent.
