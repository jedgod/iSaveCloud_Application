# iSaveCloud Backend Implementation Pack

Includes concrete NestJS modules for:
- Auth: register, login, refresh token foundations
- Files: S3/MinIO upload, list, trash, restore
- Vault: AES-256-GCM encryption/decryption with user PIN/passphrase material
- Sharing: expiring/password-capable share link model
- Billing: Stripe Checkout foundation
- Prisma: production-oriented schema for users, sessions, files, folders, shares, vault, subscriptions, audit logs
- Docker Compose: PostgreSQL, Redis, MinIO
- Swagger available at `/docs`

Run:
```bash
pnpm install
cp .env.example .env
pnpm db:generate
pnpm db:migrate
pnpm db:seed
pnpm --filter @isavecloud/api dev
pnpm --filter @isavecloud/web dev
```
