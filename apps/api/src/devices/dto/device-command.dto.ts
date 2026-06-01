import { IsEnum, IsOptional, IsString, IsObject } from "class-validator";

export enum DeviceCommandType {
  SYNC_NOW = "SYNC_NOW",
  REMOTE_LOCK = "REMOTE_LOCK",
  PREVENT_WIPE = "PREVENT_WIPE",
  ALLOW_WIPE = "ALLOW_WIPE",
  GENERATE_REPORT = "GENERATE_REPORT",
  ENABLE_MONITORING = "ENABLE_MONITORING",
  DISABLE_MONITORING = "DISABLE_MONITORING",
  LOST_MODE = "LOST_MODE",
  REVOKE_DEVICE = "REVOKE_DEVICE",
}

export class DeviceCommandDto {
  @IsEnum(DeviceCommandType)
  command: DeviceCommandType;

  @IsOptional()
  @IsString()
  reason?: string;

  @IsOptional()
  @IsObject()
  payload?: Record<string, any>;
}
