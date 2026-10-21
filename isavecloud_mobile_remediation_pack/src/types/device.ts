import {z} from 'zod';
export const DeviceSchema=z.object({id:z.string().uuid(),name:z.string(),platform:z.enum(['android','ios','web']),trustStatus:z.enum(['pending','verified','revoked']),lastSeenAt:z.string().datetime().nullable()});
export const DeviceCommandSchema=z.object({id:z.string().uuid(),deviceId:z.string().uuid(),type:z.enum(['locate','lock','lost_mode','alarm']),status:z.enum(['queued','delivered','acknowledged','executed','verified','failed','expired']),createdAt:z.string().datetime(),expiresAt:z.string().datetime(),verifiedAt:z.string().datetime().nullable()});
export type DeviceCommand=z.infer<typeof DeviceCommandSchema>;
