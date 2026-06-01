import { ArrayMinSize, IsArray, IsBoolean, IsEmail, IsEnum, IsInt, IsOptional, IsString, Max, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export enum IdTypeDto { GOVERNMENT_ID='GOVERNMENT_ID', SCHOOL_ID='SCHOOL_ID', PASSPORT='PASSPORT', BIRTH_CERTIFICATE='BIRTH_CERTIFICATE' }

export class IdentificationDto {
  @IsEnum(IdTypeDto) type!: IdTypeDto;
  @IsString() documentNumber!: string;
  @IsInt() @Min(1900) @Max(2100) yearIssued!: number;
  @IsOptional() @IsString() expiryDate?: string;
  @IsOptional() @IsString() frontUrl?: string;
  @IsOptional() @IsString() backUrl?: string;
}

export class RegisterDeviceDto {
  @IsString() fullName!: string;
  @IsEmail() email!: string;
  @IsOptional() @IsString() phone?: string;
  @IsString() address!: string;
  @IsOptional() @IsString() city?: string;
  @IsOptional() @IsString() state?: string;
  @IsString() country!: string;

  @IsArray() @ArrayMinSize(2) @ValidateNested({ each: true }) @Type(() => IdentificationDto)
  identifications!: IdentificationDto[];

  @IsString() deviceNickname!: string;
  @IsString() brandModel!: string;
  @IsString() osTypeVersion!: string;
  @IsOptional() @IsString() imei?: string;
  @IsOptional() @IsString() esn?: string;
  @IsOptional() @IsString() serial?: string;
  @IsOptional() @IsInt() yearProduced?: number;

  @IsOptional() @IsString() receiptUrl?: string;
  @IsOptional() @IsString() storeName?: string;
  @IsOptional() @IsString() datePurchased?: string;
  @IsOptional() @IsString() warrantyExpiry?: string;

  @IsBoolean() trackingEnabled!: boolean;
  @IsBoolean() lockWipeEnabled!: boolean;
  @IsBoolean() encryptionEnabled!: boolean;
  @IsInt() cloudQuotaGb!: number;
}
