import { Injectable } from '@nestjs/common';

@Injectable()
export class BotDetectionService {
  score(headers: Record<string, string | string[] | undefined>): number {
    const ua = String(headers['user-agent'] ?? '').toLowerCase();
    if (!ua) return 80;
    if (/curl|python|scrapy|bot|spider|headless/.test(ua)) return 85;
    if (!headers['accept-language']) return 40;
    return 5;
  }
}
