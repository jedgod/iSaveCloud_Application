import { IsIn, IsOptional, IsString, Length, Matches } from 'class-validator';
import type { RemoteAction } from '../interfaces/ports';

const ACTIONS: RemoteAction[] = [
  'LOCK',
  'ENABLE_LOST_MODE',
  'DISABLE_LOST_MODE',
  'REQUEST_LOCATION',
  'PLAY_ALARM',
  'APPLY_RESET_HARDENING',
  'ERASE_DEVICE',
];

export class RequestRemoteActionDto {
  @IsIn(ACTIONS)
  action!: RemoteAction;

  @IsString()
  @Length(8, 160)
  @Matches(/^[A-Za-z0-9._:-]+$/)
  idempotencyKey!: string;

  @IsString()
  @Length(10, 500)
  reason!: string;

  // Required for erase; ignored for all other actions.
  @IsOptional()
  @IsString()
  @Length(10, 80)
  confirmationPhrase?: string;
}

export class ApproveEraseDto {
  @IsString()
  @Length(10, 80)
  confirmationPhrase!: string;
}
