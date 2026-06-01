# Backend + Server Wire Connection

## Backend entrypoints

```txt
GET    /api/v1/health
POST   /api/v1/auth/register
POST   /api/v1/auth/login
POST   /api/v1/auth/refresh
GET    /api/v1/auth/me
GET    /api/v1/files
POST   /api/v1/files/upload-url
POST   /api/v1/files/:id/complete
GET    /api/v1/files/:id/download-url
DELETE /api/v1/files/:id
GET    /api/v1/vault
POST   /api/v1/vault
POST   /api/v1/vault/unlock
GET    /api/v1/billing/plans
GET    /api/v1/billing/subscription
POST   /api/v1/billing/checkout
GET    /api/v1/devices
POST   /api/v1/devices
GET    /api/v1/sharing
POST   /api/v1/sharing/links
```

## Connection flow

```txt
Web/Mobile Login
  -> POST /auth/login
  -> stores accessToken + refreshToken
  -> sends Authorization: Bearer <accessToken>
  -> calls Files/Vault/Billing/Devices APIs

File Upload
  -> POST /files/upload-url
  -> PUT file directly to S3/MinIO signed URL
  -> POST /files/:id/complete

Vault
  -> POST /vault with plaintext secret
  -> API encrypts using AES-256-GCM
  -> stores encrypted payload only
```

## What is left after this pack

```txt
- Replace mock Stripe checkout with real Stripe SDK session creation
- Add refresh-token auto-retry interceptor on web/mobile
- Add RBAC guard for admin APIs
- Add audit log writes on sensitive endpoints
- Add multipart uploads for very large files
- Add file preview workers
- Add production S3/R2 bucket policy
- Add email provider for verification/password reset
```
