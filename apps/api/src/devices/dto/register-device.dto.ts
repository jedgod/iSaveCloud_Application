import {
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Min,
} from "class-validator";

export enum DeviceType {
  PHONE = "PHONE",
  TABLET = "TABLET",
  LAPTOP = "LAPTOP",
  DESKTOP = "DESKTOP",
  OTHER = "OTHER",
}

export class RegisterDeviceDto {
  @IsString()
  name: string;

  @IsEnum(DeviceType)
  type: DeviceType;

  @IsOptional()
  @IsString()
  model?: string;

  @IsOptional()
  @IsString()
  serialNumber?: string;

  @IsOptional()
  @IsString()
  imei?: string;

  @IsOptional()
  @IsString()
  platform?: "ANDROID" | "IOS" | "WINDOWS" | "MACOS" | "LINUX";

  @IsOptional()
  @IsString()
  fcmToken?: string;

  @IsOptional()
  @IsString()
  apnsToken?: string;

  @IsOptional()
  @IsString()
  mdmEnrollmentId?: string;

  @IsOptional()
  @IsNumber()
  @Min(1)
  storageTotalGb?: number;
}
