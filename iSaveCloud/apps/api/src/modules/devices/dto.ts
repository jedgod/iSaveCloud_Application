import { IsEnum, IsOptional, IsString } from 'class-validator';
import { DevicePlatform, IdentifierType } from '@prisma/client';
export class CreateDeviceDto {
  @IsString() nickname!: string;
  @IsEnum(DevicePlatform) platform!: DevicePlatform;
  @IsOptional() @IsString() manufacturer?: string;
  @IsOptional() @IsString() model?: string;
  @IsOptional() @IsString() color?: string;
  @IsOptional() @IsEnum(IdentifierType) identifierType?: IdentifierType;
  @IsOptional() @IsString() identifierValue?: string;
}
