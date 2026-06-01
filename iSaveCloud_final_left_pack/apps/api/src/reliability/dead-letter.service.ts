import { Injectable, Logger } from '@nestjs/common';

@Injectable()
export class DeadLetterService {
  private logger = new Logger(DeadLetterService.name);
  async publish(queue: string, payload: unknown, error: unknown) {
    this.logger.error(JSON.stringify({ queue, payload, error: String(error), ts: new Date().toISOString() }));
    return { queue, stored: true };
  }
}
