import { IsNumber, IsOptional, IsString, IsBoolean } from "class-validator";

export class AgentHeartbeatDto {
  @IsString()
  deviceId: string;

  @IsOptional()
  @IsString()
  status?: "ONLINE" | "OFFLINE" | "SYNCING" | "LOCKED" | "COMPROMISED";

  @IsOptional()
  @IsNumber()
  storageUsedGb?: number;

  @IsOptional()
  @IsNumber()
  battery?: number;

  @IsOptional()
  gps?: Record<string, any>;

  @IsOptional()
  @IsBoolean()
  rooted?: boolean;

  @IsOptional()
  @IsBoolean()
  charging?: boolean;

  @IsOptional()
  @IsString()
  network?: string;

  @IsOptional()
  @IsNumber()
  storage?: number;

  @IsOptional()
  @IsBoolean()
  wipeProtectionActive?: boolean;

  @IsOptional()
  @IsBoolean()
  factoryResetProtectionActive?: boolean;

  @IsOptional()
  @IsString()
  agentVersion?: string;

  @IsOptional()
  @IsString()
  platform?: "ANDROID" | "IOS" | "WINDOWS" | "MACOS" | "LINUX";
}
