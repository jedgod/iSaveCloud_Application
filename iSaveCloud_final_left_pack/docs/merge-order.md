# Merge Order

1. Backend auth/storage/billing/vault pack is already included in this upgraded folder.
2. Apply frontend wiring pack.
3. Apply remaining structure pack.
4. Apply this final left pack.
5. Run `pnpm install` from the monorepo root.
6. Run `pnpm prisma:migrate` or the equivalent API migration script.
7. Run `pnpm -r build`.
8. Start Docker dependencies and run smoke tests.
