import { IsNumber, IsObject, IsOptional, IsString } from 'class-validator';

export class BackupAgentStatusDto {
  @IsString()
  jobId: string;

  @IsString()
  status: 'RUNNING' | 'COMPLETED' | 'FAILED';

  @IsOptional()
  @IsNumber()
  progress?: number;

  @IsOptional()
  @IsString()
  fileKey?: string;

  @IsOptional()
  @IsString()
  fileUrl?: string;

  @IsOptional()
  @IsString()
  checksum?: string;

  @IsOptional()
  @IsString()
  failureReason?: string;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, any>;

  @IsOptional()
  @IsNumber()
  sizeBytes?: number;
}