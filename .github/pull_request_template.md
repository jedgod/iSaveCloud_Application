## What and why

## Risk
- [ ] Touches authentication, sessions, MFA, step-up, uploads, billing, or device commands (needs a security-minded reviewer)
- [ ] Includes a database migration (state: additive? reversible? applied where?)
- [ ] Changes environment variables (documented in `.env.example` with placeholders only)

## Evidence
- [ ] `npx jest -c jest.scratch.config.js --runInBand` (API, disposable PostgreSQL) result:
- [ ] `npm test`, web and mobile typecheck result:
- [ ] New behaviour has a test; failure paths fail closed

## Safety
- [ ] No secrets, tokens, real credentials or personal data in the diff (`node scripts/check-no-secrets.cjs`)
- [ ] Not deployed, not migrated in production by this PR
- [ ] Rollback: how to undo this change
