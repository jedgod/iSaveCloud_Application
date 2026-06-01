import { IsString } from "class-validator";

export class StartRestoreDto {
  @IsString()
  backupId: string;

  @IsString()
  sourceDeviceId: string;

  @IsString()
  targetDeviceId: string;
}
