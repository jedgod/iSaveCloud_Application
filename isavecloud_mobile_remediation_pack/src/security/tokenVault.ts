import * as SecureStore from 'expo-secure-store'; import {Session,SessionSchema} from '@/types/auth';
const KEY='isavecloud.session.v1';
export const tokenVault={async save(s:Session){await SecureStore.setItemAsync(KEY,JSON.stringify(SessionSchema.parse(s)),{keychainAccessible:SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY})},async load(){const r=await SecureStore.getItemAsync(KEY);if(!r)return null;try{return SessionSchema.parse(JSON.parse(r))}catch{await SecureStore.deleteItemAsync(KEY);return null}},async clear(){await SecureStore.deleteItemAsync(KEY)}};
