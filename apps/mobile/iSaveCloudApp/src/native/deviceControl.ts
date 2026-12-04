import {NativeModules, Platform} from 'react-native';
import {z} from 'zod';

const capabilitiesSchema = z.object({
  platform: z.enum(['android', 'ios']), canPlayAlarm: z.boolean(), canDirectlyLockDevice: z.boolean().optional(),
  canForceLock: z.boolean().optional(), canEnableLockTask: z.boolean().optional(), isAdminActive: z.boolean().optional(),
  isDeviceOwner: z.boolean().optional(), requiresMdmForLostMode: z.boolean().optional(), requiresApnsForWake: z.boolean().optional(),
});
const lockEvidenceSchema = z.object({
  method: z.literal('DevicePolicyManager.lockNow'), managementMode: z.enum(['DEVICE_OWNER', 'DEVICE_ADMIN', 'PROFILE_OWNER']),
  adminActive: z.boolean(), deviceSecure: z.boolean(), deviceLockedAfter: z.boolean(), observedAt: z.string(),
});
const scanSchema = z.object({engine:z.string().optional(),scanMode:z.string().optional(),platform:z.string().optional(),scannedAt:z.string().optional(),packagesReviewed:z.number().optional(),checks:z.array(z.object({id:z.string(),title:z.string(),passed:z.boolean()})).default([]),findings:z.array(z.object({id:z.string(),severity:z.string(),title:z.string(),detail:z.string()})).default([])});
export type SecurityScanResult = z.infer<typeof scanSchema>;
const keySchema = z.object({publicKeyPem:z.string(),chain:z.array(z.string()).min(2)});
type FormatPolicyReadback={deviceOwner:boolean;factoryResetBlocked:boolean;safeBootBlocked:boolean;addUserBlocked:boolean};
type NativeControl={setFormatProtection?(enabled:boolean):Promise<FormatPolicyReadback>;getCapabilities():Promise<unknown>;getLockEvidence?():Promise<unknown>;requestAdminActivation?():Promise<boolean>;forceLock?():Promise<boolean>;enableLostMode?(message:string,callback?:string):Promise<boolean>;disableLostMode?():Promise<boolean>;generateAttestedKey?(alias:string,challenge:string):Promise<unknown>;signWithKey?(alias:string,message:string):Promise<string>;hasKey?(alias:string):Promise<boolean>;deleteKey?(alias:string):Promise<boolean>;runSecurityScan?(mode:string):Promise<unknown>;playAlarm(sound?:string):Promise<boolean>;stopAlarm():Promise<boolean>};
const native=NativeModules.IsaveDeviceControl as NativeControl|undefined;
function required(){if(!native)throw new Error('Native device control requires a development or release build, not Expo Go.');return native;}
export const deviceControl={
  async setFormatProtection(enabled:boolean){if(Platform.OS!=='android'||!required().setFormatProtection)throw new Error('Managed format protection requires the updated Android build.');return required().setFormatProtection!(enabled);},
  async capabilities(){return capabilitiesSchema.parse(await required().getCapabilities());},
  async lockEvidence(){const control=required();if(Platform.OS!=='android'||!control.getLockEvidence)throw new Error('Verified lock evidence requires the updated Android build.');return lockEvidenceSchema.parse(await control.getLockEvidence!());},
  async requestAndroidAdmin(){if(Platform.OS!=='android'||!required().requestAdminActivation)throw new Error('Android administration is unavailable.');return required().requestAdminActivation!();},
  async lock(){if(Platform.OS!=='android'||!required().forceLock)throw new Error('Direct iOS lock requires managed MDM.');return required().forceLock!();},
  async enableLostMode(message:string,callback?:string){if(Platform.OS!=='android'||!required().enableLostMode)throw new Error('Lost Mode requires an enrolled native management agent.');return required().enableLostMode!(message,callback);},
  async disableLostMode(){if(Platform.OS!=='android'||!required().disableLostMode)throw new Error('Lost Mode can only be stopped by the Android management agent.');return required().disableLostMode!();},
  async runSecurityScan(mode:string){if(Platform.OS!=='android'||!required().runSecurityScan)throw new Error('Device scanning is not available on this platform.');return scanSchema.parse(await required().runSecurityScan!(mode));},
  async generateAttestedKey(alias:string,challenge:string){if(Platform.OS!=='android'||!required().generateAttestedKey)throw new Error('Hardware key attestation is only available on Android.');return keySchema.parse(await required().generateAttestedKey!(alias,challenge));},
  async signWithKey(alias:string,message:string){if(!required().signWithKey)throw new Error('Device signing is unavailable.');return required().signWithKey!(alias,message);},
  async hasKey(alias:string){return required().hasKey?required().hasKey!(alias):false;},
  async deleteKey(alias:string){return required().deleteKey?required().deleteKey!(alias):false;},
  async playAlarm(){return required().playAlarm();}, async stopAlarm(){return required().stopAlarm();},
};
