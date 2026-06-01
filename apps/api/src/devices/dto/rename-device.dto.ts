import { IsString, MinLength } from "class-validator";

export class RenameDeviceDto {
  @IsString()
  @MinLength(2)
  name: string;
}
