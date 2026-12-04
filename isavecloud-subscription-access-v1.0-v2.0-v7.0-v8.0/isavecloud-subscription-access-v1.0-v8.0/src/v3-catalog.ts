import { createHash } from 'node:crypto';
import { z } from 'zod';
import { policies, type Plan, type Feature } from './policy.js';
export const PlanSchema = z.enum(['free','plus','premium','enterprise']);
export const CatalogSchema = z.object({version:z.string().regex(/^v[0-9]+\.[0-9]+$/),effectiveAt:z.string().datetime(),plans:z.partialRecord(PlanSchema,z.record(z.string(),z.union([z.number().int().nonnegative(),z.null()]))) });
export type Catalog = z.infer<typeof CatalogSchema>;
export const catalog: Catalog = {version:'v3.0',effectiveAt:'2026-01-01T00:00:00.000Z',plans:policies};
export const catalogHash = createHash('sha256').update(JSON.stringify(catalog)).digest('hex');
export function resolveEntitlement(plan: string, feature: string): number|null {
 if(!PlanSchema.safeParse(plan).success || !(feature in policies.free)) throw new Error('UNKNOWN_ENTITLEMENT');
 return policies[plan as Plan][feature as Feature];
}
