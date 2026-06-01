# iSaveCloud Variant Placeholder Page Patch

Copy each top-level variant folder into the matching project root. This pack replaces placeholder-only pages with complete Next.js App Router page implementations.

## Variants covered
- iSaveCloud: backup, billing, devices, files, location, login, recovery-report, register, settings, sharing, theft-mode, vault
- iSaveCloud-n: backup, billing, devices, files, location, login, recovery-report, register, settings, sharing, theft-mode, vault
- iSaveCloud-n1: backup, billing, files, location, settings, sharing, vault
- iSaveCloud_gap_identified_pack-n2: backup, billing, files, location, settings, sharing, vault

## Notes
- Pages use existing `../../components/protected-route` where required.
- Auth pages use existing `../../lib/auth` login/register/sessionStore helpers.
- Styling uses Tailwind utility classes only.
