import { type WriteResult } from '../writer/contextWriter';
import { type SummarizeStats, type SummaryPlan } from '../summarizer/llmSummarizer';
export type Phase = 'scan' | 'parse' | 'resolve' | 'graph' | 'llm' | 'write';
export interface ProgressDetail {
    done?: number;
    total?: number;
    file?: string;
    /** LLM phase: this file came from the cache (or was skipped) — excluded from ETA */
    fromCache?: boolean;
}
export interface CostEstimate {
    provider: string;
    model: string;
    files: number;
    requests: number;
    approxTokens: number;
    low: number;
    high: number;
    /** false → generic rate, the model isn't in the price table */
    knownPrice: boolean;
}
export interface RunGenerateOptions {
    targetDir: string;
    skipLlm?: boolean;
    dryRun?: boolean;
    yes?: boolean;
    maxFiles?: number;
    concurrency?: number;
    anthropicApiKey?: string;
    openaiApiKey?: string;
    geminiApiKey?: string;
    /** Ignore parse + LLM caches (fresh run). */
    clearCache?: boolean;
    /** Print LLM pipeline debug lines to stderr. */
    debugLlm?: boolean;
    onProgress?: (phase: Phase, detail?: ProgressDetail) => void;
    /** Warnings / hints that should be shown to the user (never thrown). */
    onNotice?: (level: 'warn' | 'info', message: string) => void;
    /** Asked before spending money on a cloud provider (unless `yes`). Return false to skip the LLM. */
    confirmCost?: (estimate: CostEstimate) => Promise<boolean>;
}
export interface GenerateResult {
    targetDir: string;
    contextDir: string;
    files: number;
    languages: [string, number][];
    parseReused: number;
    sourceBytes: number;
    skippedLarge: number;
    imports: {
        local: number;
        resolved: number;
    };
    graph: {
        nodes: number;
        edges: number;
        cycles: string[];
    };
    summaries: SummarizeStats & {
        mode: 'llm' | 'skipped' | 'unavailable' | 'declined';
    };
    write?: WriteResult;
    timings: Partial<Record<Phase, number>>;
    totalMs: number;
    dryRun?: {
        plan: SummaryPlan;
        provider: string;
        model: string;
        cost?: CostEstimate;
    };
}
export declare function runGenerate(opts: RunGenerateOptions): Promise<GenerateResult>;
//# sourceMappingURL=runGenerate.d.ts.map