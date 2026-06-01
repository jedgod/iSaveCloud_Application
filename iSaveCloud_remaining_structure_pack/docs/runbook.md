# Operations Runbook

## Failed uploads
- Check `file-processing` queue.
- Verify object storage credentials.
- Requeue failed job after root cause is fixed.

## Billing webhook failure
- Replay Stripe webhook.
- Verify signature secret.
- Check subscription row and invoice row.

## Suspicious account
- Revoke sessions.
- Mark device as untrusted.
- Force password reset.
- Review audit logs.
