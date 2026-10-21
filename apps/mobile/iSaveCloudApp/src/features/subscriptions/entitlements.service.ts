import {z} from 'zod';import {apiRequest} from '../../services/api';
export const EntitlementsSchema=z.object({plan:z.unknown().optional(),active:z.boolean().optional(),expiresAt:z.string().nullable().optional(),permissions:z.array(z.string()).default([])}).passthrough();
export const fetchEntitlements=(token:string)=>apiRequest('/me/entitlements',{token,schema:EntitlementsSchema});
