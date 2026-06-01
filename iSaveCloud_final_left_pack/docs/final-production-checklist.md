# Final Production Checklist

## Required before launch
- Rotate all secrets and remove default seed password.
- Enable HTTPS-only cookies and HSTS.
- Run Prisma migrations against production database.
- Configure S3/R2 lifecycle rules and bucket encryption.
- Configure Stripe webhook endpoint and verify signatures.
- Enable log redaction for passwords, tokens, vault keys, and payment data.
- Run API, frontend, worker, and smoke tests.
- Confirm backup restore procedure works.
- Confirm account deletion and data export workflows.
- Configure monitoring alerts for API errors, queue failures, storage quota, and billing webhook failures.
