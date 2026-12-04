import {Injectable, Logger, OnModuleDestroy, OnModuleInit} from '@nestjs/common';
import {AndroidEventLeaseService} from './android-event-lease.service';

/** Reclaims abandoned provider-event leases on each MDM instance. The SQL update is safe across instances. */
@Injectable()
export class AndroidEventRecoveryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AndroidEventRecoveryService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly leases: AndroidEventLeaseService) {}

  onModuleInit(): void {
    this.timer = setInterval(() => { void this.recover(); }, 30_000);
    this.timer.unref?.();
    void this.recover();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async recover(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const count = await this.leases.recoverExpired();
      if (count > 0) this.logger.warn(`Requeued ${count} expired Android provider event lease(s)`);
    } catch (error) {
      this.logger.error('Failed to recover expired Android provider event leases', error instanceof Error ? error.stack : String(error));
    } finally {
      this.running = false;
    }
  }
}
