import { Controller, MessageEvent, Param, Query, Sse } from '@nestjs/common';
import { from, interval, map, Observable, of, switchMap } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { RecoveryService } from './recovery.service';

@Controller('recovery')
export class RecoveryLiveController {
  constructor(private readonly recoveryService: RecoveryService) {}

  @Sse('cases/:caseId/live')
  liveCase(
    @Param('caseId') caseId: string,
    @Query('userId') userId?: string,
  ): Observable<MessageEvent> {
    const resolvedUserId = userId?.trim() || 'local-user';

    return interval(3000).pipe(
      switchMap(() =>
        from(this.recoveryService.getLiveSnapshot(resolvedUserId, caseId)).pipe(
          catchError(() =>
            of({
              evidenceCount: 0,
              latestLocation: null,
              backupCount: 0,
              auditCount: 0,
              updatedAt: new Date().toISOString(),
            }),
          ),
        ),
      ),
      map((snapshot) => ({ data: snapshot })),
    );
  }
}
