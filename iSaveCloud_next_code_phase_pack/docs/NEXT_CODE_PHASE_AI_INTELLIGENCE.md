# Next Code Phase: AI + Smart Cloud Intelligence

## Added modules

- `apps/api/src/modules/ai`
- `apps/api/src/workers/ai.worker.ts`
- `apps/web/app/search/page.tsx`
- `apps/web/app/intelligence/page.tsx`
- `apps/mobile/iSaveCloudApp/src/features/cloud/screens/SmartSearchScreen.tsx`
- `apps/admin/app/intelligence/page.tsx`
- `infrastructure/prisma/ai-extension.prisma`

## How to run

```bash
docker compose -f docker-compose.ai.yml up -d
pnpm install
pnpm --filter api start:dev
pnpm --filter web dev
```

## Merge Prisma models

Copy the models from:

```txt
infrastructure/prisma/ai-extension.prisma
```

into your main Prisma schema, then run:

```bash
pnpm prisma migrate dev --name add_ai_file_intelligence
```

## Next after this pack

1. Replace in-memory search with Meilisearch or OpenSearch.
2. Replace placeholder OCR with Tesseract, Textract, or Google Vision.
3. Replace placeholder summary with your LLM provider.
4. Persist AI job status in Prisma.
5. Add UI notifications when processing completes.
