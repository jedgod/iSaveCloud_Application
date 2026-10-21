import {z} from 'zod';
const schema=z.object({EXPO_PUBLIC_ENVIRONMENT:z.enum(['development','staging','production']).default('development'),EXPO_PUBLIC_API_ORIGIN:z.string().url(),EXPO_PUBLIC_REQUEST_TIMEOUT_MS:z.coerce.number().positive().default(15000),EXPO_PUBLIC_ENABLE_BACKGROUND_LOCATION:z.coerce.boolean().default(false),EXPO_PUBLIC_ENABLE_BACKUP:z.coerce.boolean().default(false),EXPO_PUBLIC_ENABLE_BILLING:z.coerce.boolean().default(false)});
export const env=schema.parse(process.env);
if(env.EXPO_PUBLIC_ENVIRONMENT==='production'&&!env.EXPO_PUBLIC_API_ORIGIN.startsWith('https://')) throw new Error('Production API origin must use HTTPS.');
