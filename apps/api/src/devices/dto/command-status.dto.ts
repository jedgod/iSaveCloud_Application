import { IsEnum, IsObject, IsOptional, IsString } from "class-validator";

export enum AgentCommandStatus {
  ACKNOWLEDGED = "ACKNOWLEDGED",
  RUNNING = "RUNNING",
  COMPLETED = "COMPLETED",
  FAILED = "FAILED",
}

export class CommandStatusDto {
  @IsString()
  commandId: string;

  @IsEnum(AgentCommandStatus)
  status: AgentCommandStatus;

  @IsOptional()
  @IsString()
  failureReason?: string;

  @IsOptional()
  @IsObject()
  result?: Record<string, any>;
}
