# Final Platform Extension Guide

New components:
- apps/desktop
- packages/sync-engine
- packages/zero-knowledge
- apps/api/src/modules/organizations
- apps/api/src/modules/collaboration
- apps/api/src/modules/data-rooms
- apps/api/src/modules/integrations
- apps/api/src/modules/ai-agent
- apps/api/src/modules/usage-billing
- infrastructure/search
- infrastructure/cdn

Run:
```bash
pnpm install
docker compose -f docker-compose.final.yml up -d
pnpm --filter @isavecloud/desktop dev
pnpm --filter api start:dev
pnpm --filter web dev
```

Merge `infrastructure/prisma/final-extension.prisma` into your main Prisma schema.
