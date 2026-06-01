import { IsObject, IsOptional, IsString } from 'class-validator';

export class LostModeAgentStatusDto {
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
