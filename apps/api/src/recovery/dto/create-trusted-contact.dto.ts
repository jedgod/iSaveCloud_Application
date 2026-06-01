import { IsBoolean, IsEmail, IsOptional, IsString } from "class-validator";

export class CreateTrustedContactDto {
  @IsString()
  name: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  relationship?: string;

  @IsOptional()
  @IsBoolean()
  notifyOnRecovery?: boolean;
}
