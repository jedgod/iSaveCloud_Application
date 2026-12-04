# Capability policy matrix

The backend must calculate capabilities from the enrolled provider record and current policy. The desktop UI's booleans are presentation hints only; they are never authorization.

| Action | Apple personal enrollment | Apple supervised corporate | Android Work Profile BYOD | Android fully managed corporate |
|---|---|---|---|---|
| MDM remote lock | No | If supported | No full-device lock | If supported |
| MDM Lost Mode | No | If supported by current Apple workflow | No | If supported by Android Enterprise mode |
| MDM location request | No | Supported Managed Lost Mode workflow only | No | Supported Lost Mode workflow only |
| Alarm | No | Supported Lost Mode sound workflow | No | If supported by provider |
| Reset hardening | No | Supervised restrictions/Activation Lock workflows, not absolute reset prevention | No full-device restriction | Android Enterprise reset restrictions/EFRP where supported |
| Full device erase | No | Eligible corporate device only | No; use work-profile removal/wipe only | Eligible corporate device only |

For personal devices, any consumer location-sharing or backup feature must be a separate explicit, revocable consent flow and must not be represented as MDM control.
