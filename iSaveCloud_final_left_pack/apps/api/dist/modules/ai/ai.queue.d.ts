import { Queue } from 'bullmq';
export declare const aiQueue: Queue<any, any, string, any, any, string>;
export declare function enqueueFileAnalysis(fileId: string): Promise<import("bullmq").Job<any, any, string>>;
