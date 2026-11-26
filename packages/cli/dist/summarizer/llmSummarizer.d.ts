import type { CodeContextConfig, FileContext } from '@codecontext/core';
export type Provider = 'ollama' | 'anthropic' | 'openai' | 'gemini';
export declare function priceFor(model: string): {
    price: [number, number];
    known: boolean;
};
export interface SummarizeOptions {
    config: CodeContextConfig;
    projectRoot: string;
    dryRun?: boolean;
    skipLlm?: boolean;
    yes?: boolean;
    anthropicApiKey?: string;
    openaiApiKey?: string;
    geminiApiKey?: string;
    /** Log request/response details to stderr. */
    debugLlm?: boolean;
    /** Ollama supports JSON-schema `format` (>= 0.5). Set from the preflight probe. */
    ollamaSchemaFormat?: boolean;
    /** Drop cache entries for files not in this run (set only when the run covers the whole project). */
    pruneCache?: boolean;
    /** Called after each file finishes (done is 1-based). `fromCache` is true for cache hits. */
    onProgress?: (done: number, total: number, filePath: string, fromCache: boolean) => void;
    /** Called once when requests move to a fallback model. */
    onFailover?: (from: string, to: string, reason: string) => void;
}
export interface TokenUsage {
    requests: number;
    inputTokens: number;
    outputTokens: number;
    /** Reasoning tokens (billed as output by Gemini) */
    thinkingTokens: number;
}
export interface SummarizeStats {
    provider: Provider;
    model: string;
    /** Newly summarized by the LLM this run */
    llm: number;
    /** Served from `.ai-context/cache/summaries.json` */
    cached: number;
    /** Tiny / re-export-only files kept on the parser summary */
    trivial: number;
    /** LLM call or JSON parse failed (parser summary kept) */
    failed: number;
    /** Files never attempted because the run was aborted */
    skipped: number;
    /** Why the LLM phase stopped early, if it did */
    aborted?: string;
    /** Most recent error message, for the end-of-run report */
    lastError?: string;
    usage: TokenUsage;
    /** Successful requests per model (shows failover) */
    modelsUsed: Record<string, number>;
    /** Cost of this run's requests (cloud only; `estimated` when a model isn't in the price table) */
    costUsd?: {
        value: number;
        estimated: boolean;
    };
    /** The key hit a free-tier quota: `costUsd` is list price, nothing was billed */
    freeTier?: boolean;
}
export declare function mergeDiagnostics(fc: FileContext, ...tags: string[]): FileContext;
export declare function clearSummaryCache(projectRoot: string): void;
export declare function resolveProvider(cfg: CodeContextConfig['llm']): Provider;
/** Configured model, or a sensible default when the Ollama default leaks into a cloud provider. */
export declare function resolveModel(cfg: CodeContextConfig['llm']): string;
export declare function apiKeyEnvVar(provider: Provider): string | null;
export declare function resolveApiKey(provider: Provider, keys: {
    anthropicApiKey?: string;
    openaiApiKey?: string;
    geminiApiKey?: string;
}): string | undefined;
export interface OllamaProbe {
    reachable: boolean;
    version?: string;
    models: string[];
    hasModel: boolean;
    supportsSchema: boolean;
}
export declare function modelInstalled(model: string, installed: string[]): boolean;
/** One round-trip check: is Ollama up, which version, and is the model pulled? */
export declare function probeOllama(baseUrl: string, model: string): Promise<OllamaProbe>;
/** GET base URL to see if Ollama is listening. */
export declare function checkOllamaReachable(baseUrl: string): Promise<boolean>;
/**
 * Fit a file into `budget` characters: the head of the file (imports, docs,
 * first declarations) plus every later declaration line, so the model sees
 * the whole API surface even for long files.
 */
export declare function buildExcerpt(content: string, budget: number): {
    text: string;
    truncated: boolean;
};
export declare function buildPrompt(fc: FileContext, content: string, budget: number, cloud: boolean): string;
/** Several files in one request: amortizes instructions and cuts request count (rate limits). */
export declare function buildBatchPrompt(items: {
    fc: FileContext;
    content: string;
}[], budget: number): string;
export declare function extractOllamaResponseText(data: Record<string, unknown>): string;
/** Strip markdown fences and trim. */
export declare function stripJsonFences(text: string): string;
export interface ParsedSummary {
    purpose: string;
    summary: string;
    tags?: string[];
    risks?: string[];
    entrypoints?: string[];
}
/** Tolerant JSON parse: fences, leading prose, trailing junk, echoed templates. */
export declare function parseSummaryJson(raw: string): ParsedSummary | null;
/** Map a batch reply back to files: by exact path, then by position as a fallback. */
export declare function parseBatchJson(raw: string, paths: string[]): (ParsedSummary | null)[];
export declare function geminiThinkingConfig(model: string): Record<string, unknown> | null;
/**
 * Summarize one file. Provider errors are thrown (callers decide whether to skip);
 * an unparseable reply returns the parser summary tagged `llm:parse-error`.
 */
export declare function summarizeFileContext(fc: FileContext, content: string, opts: SummarizeOptions): Promise<FileContext>;
/** Files too small or too mechanical for an LLM to add anything over the parser. */
export declare function isTrivialForLlm(fc: FileContext, content: string): boolean;
/** Group small files into multi-file requests; big files go alone. */
export declare function planBatches<T extends {
    size: number;
}>(items: T[], maxFiles: number, maxChars: number): T[][];
export interface SummaryPlan {
    cached: number;
    trivial: number;
    todo: number;
    /** Requests a run would make (after batching) */
    requests: number;
    /** Characters that would be sent for `todo` files (after excerpting) */
    inputChars: number;
}
/** What a run would do (for `--dry-run` and the cost prompt). */
export declare function planSummaries(contexts: FileContext[], readContent: (rel: string) => string, config: CodeContextConfig, projectRoot: string): SummaryPlan;
export declare function costOf(usage: TokenUsage, model: string): {
    value: number;
    estimated: boolean;
};
export declare function summarizeFiles(contexts: FileContext[], readContent: (rel: string) => string, opts: SummarizeOptions): Promise<{
    contexts: FileContext[];
    stats: SummarizeStats;
}>;
/** Rough USD estimate for cloud providers (order-of-magnitude). */
export declare function estimateCostUsd(fileCount: number, avgCharsPerFile?: number): {
    low: number;
    high: number;
    approxTokens: number;
};
/** Cost range for sending `inputChars` and getting ~180 output tokens per file. */
export declare function estimateCostFromChars(inputChars: number, fileCount: number, model?: string): {
    low: number;
    high: number;
    approxTokens: number;
    knownPrice: boolean;
};
export declare function testOllamaOnFirstFile(projectRoot: string, config: CodeContextConfig): Promise<void>;
//# sourceMappingURL=llmSummarizer.d.ts.map