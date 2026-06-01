# Final Run + Deployment Guide

## 1. Merge pack
Copy this pack into the root of your `iSaveCloud/` monorepo. Merge Prisma models into `infrastructure/prisma/schema.prisma` or `apps/api/prisma/schema.prisma` depending on your repo setup.

## 2. Install dependencies
```bash
pnpm install
pnpm --filter api add stripe @aws-sdk/client-s3 @aws-sdk/s3-request-presigner @nestjs/bullmq bullmq ioredis nodemailer sharp uuid
pnpm add -D @playwright/test supertest
```

## 3. Configure env
Copy `.env.production.example` to `.env` and replace all secrets.

For local MinIO:
```env
S3_ENDPOINT=http://localhost:9000
S3_REGION=us-east-1
S3_BUCKET=isavecloud-dev
S3_ACCESS_KEY_ID=minio
S3_SECRET_ACCESS_KEY=minio123456
S3_FORCE_PATH_STYLE=true
```

## 4. Start infrastructure
```bash
docker compose -f infrastructure/docker/docker-compose.production-hardening.yml up -d postgres redis minio
```

## 5. Run migrations
```bash
pnpm --filter api prisma:migrate:prod
```

## 6. Start API and workers
```bash
pnpm --filter api start:dev
pnpm --filter api worker:preview
```

## 7. Stripe local webhook
```bash
stripe login
stripe listen --forward-to localhost:4000/billing/webhook
```
Place the returned `whsec_...` value into `STRIPE_WEBHOOK_SECRET`.

## 8. Run web portal
```bash
pnpm --filter web dev
```

## 9. Run E2E tests
```bash
pnpm exec playwright install
pnpm exec playwright test tests/e2e
```

## Production notes
- Use AWS S3/R2 bucket with private access only.
- Enable bucket versioning and encryption.
- Set CORS on bucket to allow signed PUT from your web/mobile domains.
- Use a real SMTP provider such as SendGrid, SES, Mailgun, or Postmark.
- Rotate JWT and Stripe secrets before production launch.
- Enable API rate limiting and request logging.
- Use HTTPS everywhere.
