import { IsObject, IsOptional, IsString } from 'class-validator';

export class LockStatusDto {
  @IsString()
  commandId: string;

  @IsString()
  status: 'ACKNOWLEDGED' | 'RUNNING' | 'COMPLETED' | 'FAILED';

  @IsOptional()
  @IsString()
  failureReason?: string;

  @IsOptional()
  @IsObject()
  result?: Record<string, any>;
}
