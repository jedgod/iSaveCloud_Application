import { IsNumber, IsOptional, IsString } from "class-validator";

export class CreateLocationPointDto {
  @IsString()
  recoveryCaseId: string;

  @IsString()
  deviceId: string;

  @IsNumber()
  lat: number;

  @IsNumber()
  lng: number;

  @IsOptional()
  @IsNumber()
  accuracy?: number;

  @IsOptional()
  @IsString()
  source?: string;
}
