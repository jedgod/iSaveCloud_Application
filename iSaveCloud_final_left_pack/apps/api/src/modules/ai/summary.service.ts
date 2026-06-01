import { Injectable, Logger } from '@nestjs/common';
import OpenAI from 'openai';

const AI_PROVIDER = process.env.AI_PROVIDER ?? 'openai';
const OPENAI_MODEL = process.env.OPENAI_MODEL ?? 'gpt-4o-mini';
const MAX_INPUT_CHARS = 6000;

@Injectable()
export class SummaryService {
  private readonly logger = new Logger(SummaryService.name);

  private readonly openai: OpenAI | null =
    process.env.OPENAI_API_KEY
      ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
      : null;

  async summarize(text: string): Promise<string> {
    const cleaned = text.replace(/\s+/g, ' ').trim();
    if (!cleaned) return 'No readable content was found.';

    if (AI_PROVIDER === 'mock' || !this.openai) {
      return cleaned.length > 280 ? `${cleaned.slice(0, 280)}...` : cleaned;
    }

    if (AI_PROVIDER === 'openai') {
      return this.summarizeWithOpenAI(cleaned);
    }

    // Fallback: truncate
    return cleaned.length > 280 ? `${cleaned.slice(0, 280)}...` : cleaned;
  }

  private async summarizeWithOpenAI(text: string): Promise<string> {
    try {
      const truncated =
        text.length > MAX_INPUT_CHARS ? text.slice(0, MAX_INPUT_CHARS) : text;

      const response = await this.openai!.chat.completions.create({
        model: OPENAI_MODEL,
        messages: [
          {
            role: 'system',
            content:
              'You are a concise document summarizer. Summarize the provided text in 2–4 sentences, focusing on the key topic and important details.',
          },
          { role: 'user', content: truncated },
        ],
        max_tokens: 200,
        temperature: 0.3,
      });

      return response.choices[0]?.message?.content?.trim() ?? text.slice(0, 280);
    } catch (err) {
      this.logger.warn(`OpenAI summarization failed: ${(err as Error).message}`);
      return text.slice(0, 280);
    }
  }
}
