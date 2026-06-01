# Hardening Reference Index

This folder was augmented with hardening/security content from these source packs, copied as-is and non-destructively (missing files only, no overwrite):

- `C:\Users\cj_wo\OneDrive\Desktop\iSaveCloudApp_FS_NATIVE\iSaveCloud_production_hardening_pack\iSaveCloud_production_hardening_pack`
- `C:\Users\cj_wo\OneDrive\Desktop\iSaveCloudApp_FS_NATIVE\iSaveCloud_security_observability_compliance_reliability_pack`

## Merge Summary

- Added from production hardening pack: 25 files
- Added from security/observability/compliance/reliability pack: 56 files

## Key Added Areas

- `apps/api/src/modules/admin`
- `apps/api/src/modules/uploads`
- `apps/api/src/modules/preview`
- `apps/api/src/modules/email`
- `apps/api/src/security`
- `apps/api/src/observability`
- `apps/api/src/reliability`
- `apps/api/src/performance`
- `apps/api/src/enterprise`
- `apps/api/src/ai`
- `infrastructure/k8s`
- `infrastructure/terraform`
- `infrastructure/waf`
- `infrastructure/nginx`
- `scripts`
- `docs` hardening runbooks and matrices

## Notes

- These hardening files are present as reference assets and can be progressively wired into runtime modules.
- Core API baseline compilation currently excludes optional hardening modules via `apps/api/tsconfig.json` to keep startup/typecheck unblocked while integration is staged.
