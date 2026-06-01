import { IsBoolean, IsObject, IsOptional, IsString } from 'class-validator';

export class RenameDeviceDto {
  @IsString()
  name: string;
}

export class BackupNowDto {
  @IsOptional()
  @IsString()
  backupType?: 'FULL' | 'INCREMENTAL' | 'EVIDENCE';

  @IsOptional()
  @IsBoolean()
  encrypted?: boolean;
}

export class PlaySirenDto {
  @IsOptional()
  @IsString()
  durationSeconds?: string;

  @IsOptional()
  @IsString()
  message?: string;
}

export class SecureFreezeDto {
  @IsOptional()
  @IsBoolean()
  disableAccountChanges?: boolean;

  @IsOptional()
  @IsBoolean()
  disableSimUsage?: boolean;

  @IsOptional()
  @IsBoolean()
  freezeAuthTokens?: boolean;
}

export class WipeDeviceDto {
  @IsString()
  verificationCode: string;

  @IsOptional()
  @IsString()
  reason?: string;
}

export class TransferBackupDto {
  @IsString()
  backupId: string;

  @IsString()
  targetDeviceId: string;
}

export class UpdateDeviceSettingsDto {
  @IsOptional()
  @IsBoolean()
  backupEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  recoveryEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  wipeProtectionEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  monitoringEnabled?: boolean;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, any>;
}
