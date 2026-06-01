# iSaveCloud Final Left Pack

Upgrade note (2026-05-24): This folder has been upgraded by merging in missing files from `iSaveCloud_backend_server_wire_pack` without overwriting existing Final Left files.

This pack adds the remaining production-support layer after the backend, frontend, and remaining-structure packs:

- Complete OpenAPI spec starter
- API validation DTOs
- global error/response helpers
- seed data
- environment templates
- monitoring configs
- health checks
- rate-limit/security middleware
- production runbooks
- release checklist
- smoke tests

It now also includes the AI + enterprise data intelligence layer merged from `iSaveCloud_next_code_phase_pack`:

- semantic search and OCR stubs
- smart tagging and document summarization services
- duplicate detection and AI queue/worker scaffolding
- admin, web, and mobile intelligence entry points
- shared AI types and Prisma extension reference

Copy these files into the monorepo root and merge with existing apps/api, apps/web, apps/admin, apps/workers, infrastructure, and docs folders.

Included from backend wire pack during upgrade:

- `apps/api` server wiring modules and bootstrap files
- `apps/web` API client/session/upload wiring
- `apps/mobile/iSaveCloudApp` auth/files/vault API wiring
- `packages/sdk` shared SDK scaffold
- root `.env.example`, `docker-compose.yml`, and `package.json`
