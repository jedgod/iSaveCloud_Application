import { IsBoolean, IsEnum, IsOptional, IsString } from 'class-validator';

export enum BackupTypeDto {
  FULL = 'FULL',
  INCREMENTAL = 'INCREMENTAL',
  EVIDENCE = 'EVIDENCE',
  RECOVERY = 'RECOVERY',
}

export class CreateBackupDto {
  @IsString()
  deviceId: string;

  @IsEnum(BackupTypeDto)
  backupType: BackupTypeDto;

  @IsOptional()
  @IsBoolean()
  encrypted?: boolean;

  @IsOptional()
  @IsString()
  reason?: string;
}