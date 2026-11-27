import { DeviceRecord } from "./types";

export function canEnableAntiReset(d: DeviceRecord) {
  if (d.stolen) return {allowed:false, reason:"DEVICE_ALREADY_REPORTED_STOLEN"};
  if (!d.managed) return {allowed:false, reason:"MANAGED_ENROLLMENT_REQUIRED"};
  if (d.trustState !== "MANAGED_ACTIVE") return {allowed:false, reason:"DEVICE_NOT_TRUSTED"};
  if (!d.managementProviderId) return {allowed:false, reason:"PLATFORM_MANAGEMENT_NOT_BOUND"};
  return {allowed:true, reason:"ELIGIBLE_FOR_PLATFORM_POLICY"};
}
