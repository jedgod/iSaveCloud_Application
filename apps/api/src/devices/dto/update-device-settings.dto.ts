import { IsBoolean, IsOptional } from "class-validator";

export class UpdateDeviceSettingsDto {
  @IsOptional()
  @IsBoolean()
  wipeProtectionEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  factoryResetProtectionEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  remoteLockEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  monitoringEnabled?: boolean;
}
