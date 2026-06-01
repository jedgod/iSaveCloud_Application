import {
  IsBoolean,
  IsDateString,
  IsOptional,
  IsString,
} from 'class-validator';

export class LockDeviceDto {
  @IsOptional()
  @IsBoolean()
  requirePin?: boolean;

  @IsOptional()
  @IsBoolean()
  disableBiometricBypass?: boolean;

  @IsOptional()
  @IsString()
  recoveryMessage?: string;

  @IsOptional()
  @IsString()
  callbackNumber?: string;

  @IsOptional()
  @IsBoolean()
  enableSirenAfterLock?: boolean;

  @IsOptional()
  @IsBoolean()
  evidenceModeEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  disableUsbDebugging?: boolean;

  @IsOptional()
  @IsBoolean()
  triggerLostMode?: boolean;

  @IsOptional()
  @IsBoolean()
  preventAgentLogout?: boolean;

  @IsOptional()
  @IsDateString()
  autoLockAt?: string;
}
