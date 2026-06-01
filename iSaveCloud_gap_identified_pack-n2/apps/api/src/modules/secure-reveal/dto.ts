import { IsOptional, IsString } from 'class-validator';

export class CreateRevealSessionDto {
  @IsString()
  purpose!: string;

  @IsOptional()
  @IsString()
  deviceId?: string;

  @IsOptional()
  @IsString()
  twoFaCode?: string;
}
