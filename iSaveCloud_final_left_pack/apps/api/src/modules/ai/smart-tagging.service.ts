import { Injectable } from '@nestjs/common';

@Injectable()
export class SmartTaggingService {
  async generateTags(text: string): Promise<string[]> {
    const lowered = text.toLowerCase();
    const tags = new Set<string>();

    if (lowered.includes('invoice') || lowered.includes('payment')) tags.add('finance');
    if (lowered.includes('contract') || lowered.includes('agreement')) tags.add('legal');
    if (lowered.includes('passport') || lowered.includes('license')) tags.add('identity');
    if (lowered.includes('medical') || lowered.includes('patient')) tags.add('health');
    if (lowered.includes('tax') || lowered.includes('irs')) tags.add('tax');

    if (tags.size === 0) tags.add('general');
    return [...tags];
  }
}
