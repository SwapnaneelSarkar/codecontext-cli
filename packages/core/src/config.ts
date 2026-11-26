/**
 * .codecontextrc.json shape (non-secret settings; API keys via env/flags only)
 */
export interface CodeContextConfig {
  version: number;
  include?: string[];
  exclude?: string[];
  llm?: {
    provider: 'anthropic' | 'openai' | 'gemini' | 'ollama';
    model: string;
    temperature?: number;
    /** Max parallel LLM requests (default: 2 Ollama, 4 Gemini, 6 Anthropic/OpenAI). */
    maxConcurrency?: number;
    /** Base URL without trailing slash (default http://localhost:11434). */
    ollamaUrl?: string;
    /** If true, failed LLM responses fall back to the parser-derived FileContext. */
    skipOnError?: boolean;
    /** Per-request timeout in ms (default 120000). */
    timeoutMs?: number;
    /** Ollama `num_ctx` (default 4096). Changing it between runs reloads the model. */
    contextWindow?: number;
    /** Max source characters sent per file (default 6000 for Ollama, 12000 for cloud). */
    maxInputChars?: number;
    /** Cloud only: max files per request (default 8; 1 disables batching). */
    batchSize?: number;
    /** Cloud only: max source characters per batched request (default 48000). */
    batchChars?: number;
    /**
     * Cloud only: models to fail over to (in order) when the primary is overloaded (503) or
     * rate-limited. Default for Gemini: a sibling Flash-Lite model. `[]` disables failover.
     */
    fallbackModels?: string[];
    /** Skip the LLM for tiny / re-export-only files and use the parser summary (default true). */
    skipTrivial?: boolean;
  };
  scan?: {
    followSymlinks?: boolean;
    /** Files larger than this are skipped (usually generated or minified). Default 1024. */
    maxFileSizeKb?: number;
  };
}

export const DEFAULT_CONFIG: CodeContextConfig = {
  version: 1,
  include: ['**/*'],
  exclude: [],
  llm: {
    provider: 'ollama',
    model: 'codellama',
    temperature: 0.2,
    ollamaUrl: 'http://localhost:11434',
    skipOnError: true,
  },
  scan: {
    followSymlinks: false,
  },
};
