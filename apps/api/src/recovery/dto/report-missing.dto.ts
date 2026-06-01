import { IsEnum, IsObject, IsOptional, IsString } from "class-validator";

export enum RecoveryReportType {
  MISSING = "MISSING",
  STOLEN = "STOLEN",
}

export class ReportMissingDto {
  @IsString()
  deviceId: string;

  @IsEnum(RecoveryReportType)
  type: RecoveryReportType;

  @IsOptional()
  @IsString()
  policeCaseNo?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsObject()
  lastKnownLocation?: Record<string, any>;
}
