# Production Deployment

1. Copy `.env.example` to `.env`.
2. Set strong secrets for JWT, database, Redis, Stripe, and storage.
3. Run:

```bash
pnpm install
pnpm docker:prod
```

For public deployment, place Nginx behind a cloud load balancer and enable HTTPS with Let's Encrypt or managed certificates.
