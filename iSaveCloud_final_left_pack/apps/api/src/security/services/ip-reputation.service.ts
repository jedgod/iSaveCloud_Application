import { Injectable } from '@nestjs/common';

export type IpReputation = { ip: string; score: number; category: 'clean' | 'suspicious' | 'blocked' };

@Injectable()
export class IpReputationService {
  async check(ip: string): Promise<IpReputation> {
    const blocked = (process.env.BLOCKED_IPS ?? '').split(',').filter(Boolean);
    if (blocked.includes(ip)) return { ip, score: 100, category: 'blocked' };
    return { ip, score: 0, category: 'clean' };
  }
}
