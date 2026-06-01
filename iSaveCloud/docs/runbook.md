# iSave Cloud Local Runbook

## Prerequisites
- Node.js 20+
- pnpm 9+
- Docker Desktop

## Start infrastructure
```bash
cd infrastructure/docker
docker compose up -d
```

## Install dependencies
```bash
pnpm install
```

## Generate Prisma client
```bash
pnpm db:generate
```

## Push database schema
```bash
pnpm db:push
```

## Seed database
```bash
pnpm db:seed
```

## Start API
```bash
pnpm dev:api
```

## Start user web portal
```bash
pnpm dev:web
```

## Start admin portal
```bash
pnpm dev:admin
```

## Default seed users
- User: user@isavecloud.test / Password123!
- Admin: admin@isavecloud.test / Password123!
