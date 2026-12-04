import { IsString, Length } from 'class-validator';

export class OpenMissingCaseDto {
  @IsString()
  @Length(10, 500)
  reason!: string;
}
