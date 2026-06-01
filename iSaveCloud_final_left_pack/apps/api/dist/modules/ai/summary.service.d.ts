export declare class SummaryService {
    private readonly logger;
    private readonly openai;
    summarize(text: string): Promise<string>;
    private summarizeWithOpenAI;
}
