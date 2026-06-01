import { Injectable } from '@nestjs/common';

@Injectable()
export class SummaryService {
  async summarize(text: string): Promise<string> {
    // Production option:
    // call OpenAI/Anthropic/local LLM through a provider interface.
    const cleaned = text.replace(/\s+/g, ' ').trim();
    if (!cleaned) return 'No readable content was found.';
    return cleaned.length > 280
      ? `${cleaned.slice(0, 280)}...`
      : cleaned;
  }
}
