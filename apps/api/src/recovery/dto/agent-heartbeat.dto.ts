import { IsBoolean, IsNumber, IsObject, IsOptional, IsString } from 'class-validator';

export class AgentHeartbeatDto {
  @IsString()
  deviceId: string;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsNumber()
  battery?: number;

  @IsOptional()
  @IsNumber()
  storageUsedGb?: number;

  @IsOptional()
  @IsObject()
  location?: {
    lat: number;
    lng: number;
    accuracy?: number;
  };

  @IsOptional()
  @IsBoolean()
  rooted?: boolean;

  @IsOptional()
  @IsBoolean()
  simChanged?: boolean;

  @IsOptional()
  @IsString()
  network?: string;

  @IsOptional()
  @IsString()
  agentVersion?: string;
}
