# Frontend Wiring API Contract

The web and mobile frontend expect the backend to return JSON exactly or compatibly with these shapes.

## Auth
`POST /api/auth/login`
```json
{ "accessToken": "jwt", "refreshToken": "jwt", "user": { "id": "u1", "name": "Jerry", "email": "user@example.com" } }
```

## Files
`GET /api/files`
```json
[{ "id": "f1", "name": "report.pdf", "type": "FILE", "size": 12000, "mimeType": "application/pdf" }]
```

## Uploads
`POST /api/uploads/presign`
```json
{ "uploadUrl": "https://storage-presigned-url", "fileId": "f1", "storageKey": "users/u1/report.pdf" }
```

## Vault
`POST /api/vault/unlock`
```json
{ "vaultToken": "short-lived-token", "expiresAt": "2026-05-23T12:00:00.000Z" }
```

## Billing
`GET /api/billing/plans`
```json
[{ "id": "premium", "name": "Premium", "price": 9.99, "storageGb": 200, "features": ["Secure vault", "Auto backup"] }]
```
