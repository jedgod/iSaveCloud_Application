# iSaveCloud Remaining Structure Pack

This pack completes the remaining enterprise layers around the existing backend + frontend wiring packs:

- Admin control dashboard wiring
- Background workers with Redis/BullMQ
- Production deployment files
- Testing framework
- OpenAPI/Swagger docs
- Operational runbooks

Copy these files into the existing `iSaveCloud/` monorepo.

## Standalone workspace run

If you are running this folder directly:

```bash
corepack enable
pnpm install
pnpm dev
```

Or run apps separately:

```bash
pnpm dev:admin
pnpm dev:workers
```
