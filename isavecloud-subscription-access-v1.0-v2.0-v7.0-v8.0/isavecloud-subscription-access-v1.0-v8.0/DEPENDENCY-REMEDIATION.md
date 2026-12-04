# v8.0 dependency remediation (branch security/isavecloud-v8-audit-remediation)

**Release decision: NO-GO.** A clean audit does not make this production-ready; see "Still required".

## Audit before / after
| | Before | After |
|---|---|---|
| Critical | 2 (vitest, tinypool) | 0 |
| High | 4 (zod, prisma, @prisma/config, deepmerge-ts) | 0 |
| Moderate | 1 (@vitest/mocker) | 0 |
| Total | 7 | 0 (`apps/web`: 0 before and after) |

`npm audit fix` (no --force) changed nothing: every remaining fix crossed a major version.

## Dependency changes
| Package | Before | After | Note |
|---|---|---|---|
| vitest (dev) | 3.2.7 | 5.1.1 | fixes vitest/tinypool/@vitest/mocker advisories |
| vite (dev, new) | transitive 7.x | ^7 (7.3.8) pinned | Vite 8 not used; Vite 7 is supported by Vitest 5 |
| zod | 3.25.76 | 4.6.7 | fixes memory-exhaustion advisory |
| deepmerge-ts | 7.1.5 (transitive) | 8.0.2 via npm `overrides` | see Prisma note |
| prisma / @prisma/client | 6.19.3 | 6.19.3 (unchanged) | |
| react (apps/web) | 18.3.1 | unchanged | |

## Code changes
- `src/v3-catalog.ts`: Zod 4 migration. `z.record(PlanSchema, ...)` became `z.partialRecord(PlanSchema, ...)` (Zod 4 makes enum-keyed records exhaustive, which would have required all four plans) and the inner `z.record(...)` now has an explicit `z.string()` key. Accepted/rejected inputs are unchanged.
- `tests/tsconfig.json` (new): stops Vite from walking up to the parent mobile app's tsconfig, which extends a package not installed here.
- `tests/v8-validation.test.ts` (new, 23 tests): checkout/entitlement/catalog/webhook validation: oversized arrays, malformed bodies, deep nesting, unknown fields, prototype-pollution keys, plan/limit policy. Written and passing on Zod 3.25 first, then re-run unchanged on Zod 4.
- No change to subscription limits, billing logic, authentication, webhook verification, device registration, or `prisma/schema.prisma`.

## Verification (final tree)
Prisma validate pass; Prisma generate pass; `tsc --noEmit` pass; `apps/web` typecheck pass; tests 42/42 (19 original + 23 new); `npm ci --dry-run` pass. PostgreSQL integration: NOT tested.

## Review items
1. **deepmerge-ts override**: the three Prisma-chain advisories are a dev-time CLI dependency (`prisma` -> `@prisma/config` -> `deepmerge-ts`). The upstream fix is Prisma 7, a major migration (prisma.config.ts, datasource `url` moved out of the schema, driver adapters) that was deliberately not attempted. The override is tested only with `prisma validate`/`generate`; revisit when moving to Prisma 7 and remove it then.
2. Installs here used `--legacy-peer-deps` because npm 10's resolver crashed on Vitest's optional peer set; the committed lockfile installs fine with plain `npm ci`.
3. Zod 4 `.uuid()` is stricter (RFC variant check); random v4 UUIDs still pass. `.strict()`, `.passthrough()`, `.datetime()` still work but are deprecated spellings.
4. Test commands must run from a path whose drive letter/case matches the real path; a lower-case `c:` cwd made Vitest load two copies of itself.
5. Legacy `/consume` schema in `src/server.ts` is not covered by the new tests (module opens a Prisma client at import); it is unchanged.

## Still required before production (unchanged)
Real session authentication, CSRF enforcement, authoritative Stripe reconciliation, Apple/Google verification, atomic PostgreSQL quota enforcement, end-to-end tenant-isolation tests.
