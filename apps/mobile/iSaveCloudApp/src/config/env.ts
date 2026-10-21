import {z} from 'zod';
const bool=z.enum(['true','false']).default('false').transform(v=>v==='true');
const schema=z.object({environment:z.enum(['development','staging','production']).default('development'),apiBaseUrl:z.string().url().optional(),apiPort:z.coerce.number().int().min(1).max(65535).default(4101),requestTimeoutMs:z.coerce.number().positive().default(15000),backgroundLocation:bool,backup:bool,billing:bool});
export const env=schema.parse({environment:process.env.EXPO_PUBLIC_ENVIRONMENT,apiBaseUrl:process.env.EXPO_PUBLIC_API_BASE_URL,apiPort:process.env.EXPO_PUBLIC_API_PORT,requestTimeoutMs:process.env.EXPO_PUBLIC_REQUEST_TIMEOUT_MS,backgroundLocation:process.env.EXPO_PUBLIC_ENABLE_BACKGROUND_LOCATION,backup:process.env.EXPO_PUBLIC_ENABLE_BACKUP,billing:process.env.EXPO_PUBLIC_ENABLE_BILLING});
if(env.environment==='production'&&(!env.apiBaseUrl||!env.apiBaseUrl.startsWith('https://')))throw new Error('Production API base URL must use HTTPS.');
