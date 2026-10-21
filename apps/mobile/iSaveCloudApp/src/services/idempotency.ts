import * as Crypto from 'expo-crypto';
export const createIdempotencyKey=(scope:string)=>`${scope}:${Crypto.randomUUID()}`;
