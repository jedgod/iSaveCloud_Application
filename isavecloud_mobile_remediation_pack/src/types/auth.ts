import {z} from 'zod';
export const SessionSchema=z.object({accessToken:z.string().min(20),accessTokenExpiresAt:z.string().datetime(),refreshToken:z.string().min(20),refreshTokenExpiresAt:z.string().datetime(),sessionId:z.string().uuid(),user:z.object({id:z.string().uuid(),email:z.string().email(),displayName:z.string(),mfaVerified:z.boolean()})});
export type Session=z.infer<typeof SessionSchema>;
