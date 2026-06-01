import { IsIn, IsOptional, IsString } from 'class-validator';

export class RegisterDeviceDto {
  @IsString() firstName!: string;
  @IsOptional() @IsString() middleName?: string;
  @IsString() lastName!: string;

  @IsOptional() @IsString() address?: string;
  @IsOptional() @IsString() addressLine1?: string;
  @IsOptional() @IsString() addressLine2?: string;
  @IsOptional() @IsString() zipCode?: string;
  @IsOptional() @IsString() city?: string;
  @IsOptional() @IsString() state?: string;
  @IsString() country!: string;
  @IsOptional() @IsString() countryCode?: string;

  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() phoneNumber?: string;
  @IsOptional() @IsString() altPhoneNumber?: string;

  @IsOptional()
  @IsString()
  @IsIn(['smartphone', 'tablet', 'smartwatch', 'laptop', 'other', ''])
  deviceType?: string;

  @IsOptional() @IsString() brand?: string;
  @IsOptional() @IsString() modelNumber?: string;
  @IsOptional() @IsString() serialNumber?: string;
  @IsOptional() @IsString() imei?: string;
  @IsOptional() @IsString() meid?: string;
  @IsOptional() @IsString() esn?: string;
  @IsOptional() @IsString() proofOfPurchaseUri?: string;
}