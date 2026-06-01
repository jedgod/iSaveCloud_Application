import { IsOptional, IsString } from 'class-validator';

export class StopLostModeDto {
  @IsOptional()
  @IsString()
  reason?: string;
}
