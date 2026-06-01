var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var SummaryService_1;
import { Injectable, Logger } from '@nestjs/common';
import OpenAI from 'openai';
const AI_PROVIDER = process.env.AI_PROVIDER ?? 'openai';
const OPENAI_MODEL = process.env.OPENAI_MODEL ?? 'gpt-4o-mini';
const MAX_INPUT_CHARS = 6000;
let SummaryService = SummaryService_1 = class SummaryService {
    logger = new Logger(SummaryService_1.name);
    openai = process.env.OPENAI_API_KEY
        ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
        : null;
    async summarize(text) {
        const cleaned = text.replace(/\s+/g, ' ').trim();
        if (!cleaned)
            return 'No readable content was found.';
        if (AI_PROVIDER === 'mock' || !this.openai) {
            return cleaned.length > 280 ? `${cleaned.slice(0, 280)}...` : cleaned;
        }
        if (AI_PROVIDER === 'openai') {
            return this.summarizeWithOpenAI(cleaned);
        }
        return cleaned.length > 280 ? `${cleaned.slice(0, 280)}...` : cleaned;
    }
    async summarizeWithOpenAI(text) {
        try {
            const truncated = text.length > MAX_INPUT_CHARS ? text.slice(0, MAX_INPUT_CHARS) : text;
            const response = await this.openai.chat.completions.create({
                model: OPENAI_MODEL,
                messages: [
                    {
                        role: 'system',
                        content: 'You are a concise document summarizer. Summarize the provided text in 2–4 sentences, focusing on the key topic and important details.',
                    },
                    { role: 'user', content: truncated },
                ],
                max_tokens: 200,
                temperature: 0.3,
            });
            return response.choices[0]?.message?.content?.trim() ?? text.slice(0, 280);
        }
        catch (err) {
            this.logger.warn(`OpenAI summarization failed: ${err.message}`);
            return text.slice(0, 280);
        }
    }
};
SummaryService = SummaryService_1 = __decorate([
    Injectable()
], SummaryService);
export { SummaryService };
//# sourceMappingURL=summary.service.js.map