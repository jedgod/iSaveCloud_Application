import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export class ActivateLostModeDto {
  @IsOptional()
  @IsBoolean()
  aggressiveHeartbeat?: boolean;

  @IsOptional()
  @IsBoolean()
  continuousLocation?: boolean;

  @IsOptional()
  @IsBoolean()
  captureNetworkChanges?: boolean;

  @IsOptional()
  @IsBoolean()
  simChangeDetection?: boolean;

  @IsOptional()
  @IsBoolean()
  tamperDetection?: boolean;

  @IsOptional()
  @IsBoolean()
  disableFactoryReset?: boolean;

  @IsOptional()
  @IsBoolean()
  lockDevice?: boolean;

  @IsOptional()
  @IsBoolean()
  preserveBackup?: boolean;

  @IsOptional()
  @IsBoolean()
  evidenceTimelineEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  notifyTrustedContacts?: boolean;

  @IsOptional()
  @IsBoolean()
  generatePoliceCase?: boolean;

  @IsOptional()
  @IsString()
  ownerMessage?: string;

  @IsOptional()
  @IsString()
  callbackNumber?: string;

  @IsOptional()
  @IsInt()
  @Min(15)
  @Max(3600)
  heartbeatIntervalSeconds?: number;

  @IsOptional()
  @IsInt()
  @Min(15)
  @Max(3600)
  locationIntervalSeconds?: number;
}
