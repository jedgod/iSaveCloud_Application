import { Injectable } from '@nestjs/common';

@Injectable()
export class SmartTaggingService {
  async suggestTags(text: string) {
    const tags = ['document'];
    if (/invoice|payment|receipt/i.test(text)) tags.push('finance');
    if (/passport|license|identity/i.test(text)) tags.push('identity');
    return tags;
  }
}
