import { IsOptional, IsString } from 'class-validator';
export class OpenTheftCaseDto { @IsString() deviceId!: string; @IsOptional() @IsString() summary?: string; }
export class AddEvidenceDto { @IsString() title!: string; @IsOptional() @IsString() details?: string; }
