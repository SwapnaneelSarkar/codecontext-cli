import * as fs from 'fs';
import * as path from 'path';
import type { CodeContextConfig, FileContext } from '@codecontext/core';
import { sha256Hex } from '../utils/hash';

/** Bump when the prompt or output shape changes (invalidates cached summaries). */
const PROMPT_VERSION = '4';

export type Provider = 'ollama' | 'anthropic' | 'openai' | 'gemini';
type LlmConfig = NonNullable<CodeContextConfig['llm']>;

const DEFAULT_MODELS: Record<Provider, string> = {
  ollama: 'codellama',
  anthropic: 'claude-haiku-4-5-20251001',
  openai: 'gpt-4o-mini',
  // Best quality/price/availability in our benchmark (16/16 files, ~$0.001/file, no thinking tokens).
  gemini: 'gemini-3.5-flash-lite',
};

const API_KEY_ENV: Record<Exclude<Provider, 'ollama'>, string> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  gemini: 'GEMINI_API_KEY',
};

/**
 * USD per 1M tokens (input, output incl. thinking), Gemini paid tier as of 2026-11.
 * Used for estimates and the end-of-run cost line; unknown models fall back to a generic rate.
 */
const PRICES: Record<string, [number, number]> = {
  'gemini-2.5-flash-lite': [0.1, 0.4],
  'gemini-2.5-flash': [0.3, 2.5],
  'gemini-3-flash-preview': [0.5, 3],
  'gemini-3.1-flash-lite': [0.25, 1.5],
  'gemini-3.5-flash-lite': [0.3, 2.5],
  'gemini-3.6-flash': [0.75, 3.75],
  'gemini-3.8-flash': [0.75, 3.75],
};
const GENERIC_PRICE: [number, number] = [3, 15];

export function priceFor(model: string): { price: [number, number]; known: boolean } {
  const p = PRICES[model];
  return p ? { price: p, known: true } : { price: GENERIC_PRICE, known: false };
}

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
  costUsd?: { value: number; estimated: boolean };
  /** The key hit a free-tier quota: `costUsd` is list price, nothing was billed */
  freeTier?: boolean;
}

interface CacheEntry {
  summary: string;
  purpose: string;
  tags?: string[];
  risks?: string[];
  entrypoints?: string[];
  relatedConcerns?: string[];
}

interface CacheFile {
  entries: Record<string, CacheEntry>;
}

export function mergeDiagnostics(fc: FileContext, ...tags: string[]): FileContext {
  const base = [...(fc.diagnostics ?? [])];
  for (const x of tags) {
    if (x && !base.includes(x)) base.push(x);
  }
  return { ...fc, diagnostics: base };
}

function cachePath(projectRoot: string): string {
  return path.join(projectRoot, '.ai-context', 'cache', 'summaries.json');
}

function loadCache(projectRoot: string): CacheFile {
  try {
    const raw = JSON.parse(fs.readFileSync(cachePath(projectRoot), 'utf-8')) as CacheFile;
    return raw && raw.entries ? raw : { entries: {} };
  } catch {
    return { entries: {} };
  }
}

function saveCache(projectRoot: string, cache: CacheFile): void {
  const p = cachePath(projectRoot);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cache));
  fs.renameSync(tmp, p);
}

export function clearSummaryCache(projectRoot: string): void {
  try {
    fs.unlinkSync(cachePath(projectRoot));
  } catch {
    /* ignore */
  }
}

export function resolveProvider(cfg: CodeContextConfig['llm']): Provider {
  return (cfg?.provider ?? 'ollama') as Provider;
}

/** Configured model, or a sensible default when the Ollama default leaks into a cloud provider. */
export function resolveModel(cfg: CodeContextConfig['llm']): string {
  const provider = resolveProvider(cfg);
  const m = cfg?.model?.trim();
  if (!m) return DEFAULT_MODELS[provider];
  if (provider !== 'ollama' && m === DEFAULT_MODELS.ollama) return DEFAULT_MODELS[provider];
  return m;
}

export function apiKeyEnvVar(provider: Provider): string | null {
  return provider === 'ollama' ? null : API_KEY_ENV[provider];
}

export function resolveApiKey(
  provider: Provider,
  keys: { anthropicApiKey?: string; openaiApiKey?: string; geminiApiKey?: string }
): string | undefined {
  if (provider === 'anthropic') return keys.anthropicApiKey || process.env.ANTHROPIC_API_KEY;
  if (provider === 'openai') return keys.openaiApiKey || process.env.OPENAI_API_KEY;
  if (provider === 'gemini') {
    return keys.geminiApiKey || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  }
  return undefined;
}

function cacheKey(fc: FileContext, model: string, provider: string): string {
  return sha256Hex(`${fc.contentHash ?? ''}:${PROMPT_VERSION}:${provider}:${model}:${fc.filePath}`);
}

// ---------------------------------------------------------------------------
// Ollama preflight
// ---------------------------------------------------------------------------

export interface OllamaProbe {
  reachable: boolean;
  version?: string;
  models: string[];
  hasModel: boolean;
  supportsSchema: boolean;
}

async function getJson(url: string, timeoutMs: number): Promise<unknown> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

function versionAtLeast(v: string | undefined, major: number, minor: number): boolean {
  const m = /^(\d+)\.(\d+)/.exec(v ?? '');
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a > major || (a === major && b >= minor);
}

export function modelInstalled(model: string, installed: string[]): boolean {
  const want = model.includes(':') ? model : `${model}:latest`;
  return installed.some((n) => n === model || n === want);
}

/** One round-trip check: is Ollama up, which version, and is the model pulled? */
export async function probeOllama(baseUrl: string, model: string): Promise<OllamaProbe> {
  const u = baseUrl.replace(/\/$/, '');
  try {
    const [ver, tags] = await Promise.all([
      getJson(`${u}/api/version`, 3000).catch(() => ({})),
      getJson(`${u}/api/tags`, 3000),
    ]);
    const version = (ver as { version?: string }).version;
    const models = ((tags as { models?: { name?: string }[] }).models ?? [])
      .map((m) => m.name ?? '')
      .filter(Boolean);
    return {
      reachable: true,
      version,
      models,
      hasModel: modelInstalled(model, models),
      supportsSchema: versionAtLeast(version, 0, 5),
    };
  } catch {
    return { reachable: false, models: [], hasModel: false, supportsSchema: false };
  }
}

/** GET base URL to see if Ollama is listening. */
export async function checkOllamaReachable(baseUrl: string): Promise<boolean> {
  return (await probeOllama(baseUrl, DEFAULT_MODELS.ollama)).reachable;
}

// ---------------------------------------------------------------------------
// Prompt
// ---------------------------------------------------------------------------

const DECL_LINE =
  /^\s*(export\b|module\.exports|exports\.|(async\s+)?function\b|class\b|interface\b|type\s+\w+\s*=|enum\b|def\b|async\s+def\b|func\b|package\b|@\w+|(public|private|protected|static|abstract|override)\b|(const|let|var)\s+\w+\s*=\s*(async\s*)?(\(|function)|[A-Za-z_][\w<>?,\s]*\s+\w+\s*\([^)]*\)\s*(async\s*)?(\{|=>))/;

/**
 * Fit a file into `budget` characters: the head of the file (imports, docs,
 * first declarations) plus every later declaration line, so the model sees
 * the whole API surface even for long files.
 */
export function buildExcerpt(content: string, budget: number): { text: string; truncated: boolean } {
  const normalized = content.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trimEnd();
  if (normalized.length <= budget) return { text: normalized, truncated: false };

  const lines = normalized.split('\n');
  const headBudget = Math.floor(budget * 0.6);
  const out: string[] = [];
  let used = 0;
  let i = 0;
  for (; i < lines.length && used + lines[i].length + 1 <= headBudget; i++) {
    out.push(lines[i]);
    used += lines[i].length + 1;
  }
  let skipped = 0;
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (DECL_LINE.test(line) && used + line.length + 1 <= budget - 40) {
      if (skipped) out.push(`    … (${skipped} lines omitted)`);
      skipped = 0;
      out.push(line.length > 240 ? `${line.slice(0, 240)} …` : line);
      used += Math.min(line.length, 240) + 1;
    } else {
      skipped++;
    }
  }
  if (skipped) out.push(`    … (${skipped} lines omitted)`);
  return { text: out.join('\n'), truncated: true };
}

function listForPrompt(items: string[], max: number): string {
  if (items.length === 0) return '(none)';
  const shown = items.slice(0, max).join(', ');
  return items.length > max ? `${shown}, … (+${items.length - max})` : shown;
}

function fileBlock(fc: FileContext, content: string, budget: number): string {
  const { text, truncated } = buildExcerpt(content, budget);
  const role = (fc.tags ?? []).find((t) => t.startsWith('role:'))?.slice(5);
  return [
    `File: ${fc.filePath}`,
    `Language: ${fc.language}${role ? ` · role: ${role}` : ''}`,
    `Exports: ${listForPrompt(fc.exports, 30)}`,
    `Functions: ${listForPrompt(fc.functions, 40)}`,
    `Imports: ${listForPrompt(fc.imports, 20)}`,
    `--- source${truncated ? ' (excerpt: head of file + later declarations)' : ''} ---`,
    text,
    '--- end source ---',
  ].join('\n');
}

const FIELD_RULES = [
  '- purpose: one sentence (max 20 words) saying what the file is for.',
  '- summary: 2-3 sentences naming the main functions/classes, what they do, and side effects (I/O, network, DB, global state).',
];
const CLOUD_FIELD_RULES = [
  '- tags: up to 5 short lowercase topic tags.',
  '- risks: notable pitfalls (security, concurrency, error handling); [] if none.',
  '- entrypoints: exported functions/classes other code calls first; [] if none.',
];
const GROUNDING = 'Use the real identifiers from the code. Do not guess beyond what the code shows.';

export function buildPrompt(fc: FileContext, content: string, budget: number, cloud: boolean): string {
  const schema = cloud
    ? `{"purpose": string, "summary": string, "tags": string[], "risks": string[], "entrypoints": string[]}`
    : `{"purpose": string, "summary": string}`;
  return [
    'You write entries for a codebase index that AI coding agents read before editing.',
    'Summarize the file below. Respond with ONLY a JSON object, no prose, no markdown.',
    '',
    fileBlock(fc, content, budget),
    '',
    `JSON shape: ${schema}`,
    ...FIELD_RULES,
    ...(cloud ? CLOUD_FIELD_RULES : []),
    GROUNDING,
  ].join('\n');
}

/** Several files in one request: amortizes instructions and cuts request count (rate limits). */
export function buildBatchPrompt(items: { fc: FileContext; content: string }[], budget: number): string {
  return [
    'You write entries for a codebase index that AI coding agents read before editing.',
    `Summarize EACH of the ${items.length} files below independently. Respond with ONLY JSON:`,
    '{"files": [{"path": string, "purpose": string, "summary": string, "tags": string[], "risks": string[], "entrypoints": string[]}]}',
    'Exactly one entry per file, in the same order, with "path" copied exactly from the File: line.',
    ...FIELD_RULES,
    ...CLOUD_FIELD_RULES,
    GROUNDING,
    '',
    ...items.map(({ fc, content }, i) => `=== FILE ${i + 1} of ${items.length} ===\n${fileBlock(fc, content, budget)}\n`),
  ].join('\n');
}

const OLLAMA_SCHEMA = {
  type: 'object',
  properties: { purpose: { type: 'string' }, summary: { type: 'string' } },
  required: ['purpose', 'summary'],
};

const SUMMARY_PROPS = {
  purpose: { type: 'STRING' },
  summary: { type: 'STRING' },
  tags: { type: 'ARRAY', items: { type: 'STRING' } },
  risks: { type: 'ARRAY', items: { type: 'STRING' } },
  entrypoints: { type: 'ARRAY', items: { type: 'STRING' } },
};
const GEMINI_SINGLE_SCHEMA = {
  type: 'OBJECT',
  properties: SUMMARY_PROPS,
  required: ['purpose', 'summary'],
  propertyOrdering: ['purpose', 'summary', 'tags', 'risks', 'entrypoints'],
};
const GEMINI_BATCH_SCHEMA = {
  type: 'OBJECT',
  properties: {
    files: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { path: { type: 'STRING' }, ...SUMMARY_PROPS },
        required: ['path', 'purpose', 'summary'],
        propertyOrdering: ['path', 'purpose', 'summary', 'tags', 'risks', 'entrypoints'],
      },
    },
  },
  required: ['files'],
};

// ---------------------------------------------------------------------------
// Response parsing
// ---------------------------------------------------------------------------

export function extractOllamaResponseText(data: Record<string, unknown>): string {
  const r = data.response;
  if (typeof r === 'string' && r.trim().length > 0) return r;
  if (r && typeof r === 'object') return JSON.stringify(r);
  if (typeof data.message === 'string' && data.message.trim().length > 0) return data.message;
  const msg = data.message as { content?: unknown } | undefined;
  if (msg && typeof msg.content === 'string' && msg.content.trim()) return msg.content;
  throw new Error('Ollama: empty or unrecognized response shape');
}

/** Strip markdown fences and trim. */
export function stripJsonFences(text: string): string {
  let t = text.trim();
  const wrapped = /```(?:json)?\s*([\s\S]*?)```/i.exec(t);
  if (wrapped) t = wrapped[1].trim();
  else t = t.replace(/^```json\s*/i, '').replace(/```\s*$/i, '');
  return t.trim();
}

function asStringArray(v: unknown, max: number): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v
    .filter((x): x is string => typeof x === 'string')
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, max);
  return out.length ? out : undefined;
}

function clean(s: unknown): string {
  return typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '';
}

/** The model copied the schema/instructions instead of answering (whole-value match only). */
const ECHO_RE = /^(string|one sentence[^.]*|2-3 sentences[^.]*|<[^>]*>|\.\.\.|n\/a|none|todo)\.?$/i;

export interface ParsedSummary {
  purpose: string;
  summary: string;
  tags?: string[];
  risks?: string[];
  entrypoints?: string[];
}

function looseJson(raw: string, open: '{' | '['): unknown {
  const t = stripJsonFences(raw);
  try {
    return JSON.parse(t);
  } catch {
    const start = t.indexOf(open);
    const end = t.lastIndexOf(open === '{' ? '}' : ']');
    if (start < 0 || end <= start) return null;
    try {
      return JSON.parse(t.slice(start, end + 1));
    } catch {
      return null;
    }
  }
}

function toSummary(obj: unknown): ParsedSummary | null {
  if (!obj || typeof obj !== 'object') return null;
  const o = obj as Record<string, unknown>;
  const purpose = clean(o.purpose);
  const summary = clean(o.summary);
  if (!summary || ECHO_RE.test(summary) || (purpose && ECHO_RE.test(purpose))) return null;
  return {
    purpose,
    summary,
    tags: asStringArray(o.tags, 5)?.map((x) => x.toLowerCase()),
    risks: asStringArray(o.risks, 5),
    entrypoints: asStringArray(o.entrypoints, 8),
  };
}

/** Tolerant JSON parse: fences, leading prose, trailing junk, echoed templates. */
export function parseSummaryJson(raw: string): ParsedSummary | null {
  return toSummary(looseJson(raw, '{'));
}

/** Map a batch reply back to files: by exact path, then by position as a fallback. */
export function parseBatchJson(raw: string, paths: string[]): (ParsedSummary | null)[] {
  const obj = looseJson(raw, '{') as { files?: unknown } | unknown[] | null;
  const list = Array.isArray(obj) ? obj : Array.isArray(obj?.files) ? (obj!.files as unknown[]) : [];
  const byPath = new Map<string, unknown>();
  for (const e of list) {
    const p = (e as { path?: unknown })?.path;
    if (typeof p === 'string') byPath.set(p.trim(), e);
  }
  return paths.map((p, i) => toSummary(byPath.get(p) ?? (list.length === paths.length && !byPath.size ? list[i] : undefined)));
}

// ---------------------------------------------------------------------------
// Provider calls
// ---------------------------------------------------------------------------

class RequestError extends Error {
  /**
   * fatal: auth / unknown model / quota exhausted — no point trying more files.
   * overloaded: provider capacity (503 / sustained 429) — worth trying a fallback model.
   */
  constructor(
    message: string,
    readonly fatal = false,
    readonly overloaded = false,
    /** Tokens billed for a reply we couldn't use (e.g. empty / MAX_TOKENS) */
    readonly billed?: CallResult,
    /** How long this model should rest before it gets requests again */
    readonly retryAfterMs?: number,
    /** The quota that was hit is a free-tier quota (nothing is billed) */
    readonly freeTier = false
  ) {
    super(message);
  }
}

interface CallResult {
  text: string;
  inputTokens?: number;
  outputTokens?: number;
  thinkingTokens?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function callOllama(
  cfg: LlmConfig,
  model: string,
  prompt: string,
  schemaFormat: boolean,
  debug: boolean
): Promise<CallResult> {
  const url = `${(cfg.ollamaUrl ?? 'http://localhost:11434').replace(/\/$/, '')}/api/generate`;
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), cfg.timeoutMs ?? 120_000);
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: ctrl.signal,
      body: JSON.stringify({
        model,
        prompt,
        stream: false,
        format: schemaFormat ? OLLAMA_SCHEMA : 'json',
        keep_alive: '10m',
        options: {
          temperature: cfg.temperature ?? 0.2,
          num_ctx: cfg.contextWindow ?? 4096,
          num_predict: 320,
        },
      }),
    });
  } catch (e) {
    throw new RequestError(
      ctrl.signal.aborted
        ? `Ollama request timed out after ${Math.round((cfg.timeoutMs ?? 120_000) / 1000)}s`
        : `Ollama request failed: ${e instanceof Error ? e.message : String(e)}`
    );
  } finally {
    clearTimeout(timeout);
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new RequestError(`Ollama HTTP ${res.status}: ${errText.slice(0, 200)}`, res.status === 404);
  }
  let data: Record<string, unknown>;
  let text: string;
  try {
    data = (await res.json()) as Record<string, unknown>;
    text = extractOllamaResponseText(data);
  } catch (e) {
    throw new RequestError(`Ollama returned an unusable response: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (debug) {
    // eslint-disable-next-line no-console
    console.error('[LLM-DEBUG] ollama raw JSON (first 800 chars):', JSON.stringify(data).slice(0, 800));
  }
  return {
    text,
    inputTokens: typeof data.prompt_eval_count === 'number' ? data.prompt_eval_count : undefined,
    outputTokens: typeof data.eval_count === 'number' ? data.eval_count : undefined,
  };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
let anthropicClient: { key: string; client: any } | null = null;
let openaiClient: { key: string; client: any } | null = null;

const CLOUD_SYSTEM =
  'You are a senior engineer writing a codebase index. Reply with ONLY valid JSON matching the requested shape. No markdown fences.';

function sdkError(e: unknown): RequestError {
  const status = (e as { status?: number })?.status;
  const msg = e instanceof Error ? e.message : String(e);
  return new RequestError(msg, status === 401 || status === 403 || status === 404);
}

async function callAnthropic(
  cfg: LlmConfig,
  apiKey: string,
  model: string,
  prompt: string,
  maxTokens: number
): Promise<CallResult> {
  if (!anthropicClient || anthropicClient.key !== apiKey) {
    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    anthropicClient = { key: apiKey, client: new Anthropic({ apiKey, timeout: cfg.timeoutMs ?? 120_000, maxRetries: 4 }) };
  }
  try {
    const msg = await anthropicClient.client.messages.create({
      model,
      max_tokens: maxTokens,
      temperature: cfg.temperature ?? 0.2,
      system: CLOUD_SYSTEM,
      messages: [{ role: 'user', content: prompt }],
    });
    const block = (msg.content as { type: string; text?: string }[]).find((b) => b.type === 'text');
    if (!block?.text) throw new Error('Unexpected Anthropic response');
    return { text: block.text, inputTokens: msg.usage?.input_tokens, outputTokens: msg.usage?.output_tokens };
  } catch (e) {
    throw sdkError(e);
  }
}

async function callOpenAI(
  cfg: LlmConfig,
  apiKey: string,
  model: string,
  prompt: string
): Promise<CallResult> {
  if (!openaiClient || openaiClient.key !== apiKey) {
    const { default: OpenAI } = await import('openai');
    openaiClient = { key: apiKey, client: new OpenAI({ apiKey, timeout: cfg.timeoutMs ?? 120_000, maxRetries: 4 }) };
  }
  try {
    const res = await openaiClient.client.chat.completions.create({
      model,
      temperature: cfg.temperature ?? 0.2,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: CLOUD_SYSTEM },
        { role: 'user', content: prompt },
      ],
    });
    const text = res.choices[0]?.message?.content;
    if (!text) throw new Error('Empty OpenAI response');
    return { text, inputTokens: res.usage?.prompt_tokens, outputTokens: res.usage?.completion_tokens };
  } catch (e) {
    throw sdkError(e);
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/**
 * Smallest reasoning setting each Gemini family accepts. Summaries don't benefit from
 * thinking, and thinking tokens are billed as output — this is the main cost lever.
 * Families differ (3.x Flash-Lite takes `minimal`, 3.8 Flash only `low`+), so on a
 * "thinking" 400 we step down this ladder once per model and remember the result.
 */
const THINKING_LADDER: (Record<string, unknown> | null)[] = [
  { thinkingLevel: 'minimal' },
  { thinkingLevel: 'low' },
  { thinkingBudget: 0 },
  null,
];
const thinkingStep = new Map<string, number>();

export function geminiThinkingConfig(model: string): Record<string, unknown> | null {
  if (/^gemini-2\.5-pro/.test(model)) return { thinkingBudget: 128 };
  if (/^gemma/.test(model)) return null;
  const start = /^gemini-2\.5/.test(model) ? 2 : 0;
  return THINKING_LADDER[Math.min(THINKING_LADDER.length - 1, thinkingStep.get(model) ?? start)];
}

function currentThinkingStep(model: string): number {
  return thinkingStep.get(model) ?? (/^gemini-2\.5/.test(model) ? 2 : 0);
}

/**
 * Step down from `sentWith` (compare-and-set): if a concurrent request already
 * moved the model on, just retry with the newer setting instead of skipping a rung.
 */
function stepDownThinking(model: string, sentWith: number): boolean {
  const cur = currentThinkingStep(model);
  if (cur !== sentWith) return true;
  if (cur >= THINKING_LADDER.length - 1) return false;
  thinkingStep.set(model, cur + 1);
  return true;
}

function retryDelayMs(body: unknown, attempt: number, retryAfter: string | null): number {
  const details = (body as { error?: { details?: { retryDelay?: string }[] } })?.error?.details ?? [];
  for (const d of details) {
    const m = /^([\d.]+)s$/.exec(d.retryDelay ?? '');
    if (m) return Math.min(60_000, Math.ceil(parseFloat(m[1]) * 1000) + 250);
  }
  if (retryAfter && /^\d+$/.test(retryAfter)) return Math.min(60_000, Number(retryAfter) * 1000);
  return Math.min(30_000, 1000 * 2 ** attempt) + Math.floor(Math.random() * 400);
}

async function callGemini(
  cfg: LlmConfig,
  apiKey: string,
  model: string,
  prompt: string,
  schema: object,
  maxOutputTokens: number,
  debug: boolean,
  /** A fallback model exists: give up on overload after a couple of quick retries. */
  canFailOver = false
): Promise<CallResult> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const maxAttempts = 6;
  for (let attempt = 0; ; attempt++) {
    const step = currentThinkingStep(model);
    const thinking = geminiThinkingConfig(model);
    const body = {
      systemInstruction: { parts: [{ text: CLOUD_SYSTEM }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: cfg.temperature ?? 0.2,
        maxOutputTokens,
        responseMimeType: 'application/json',
        responseSchema: schema,
        ...(thinking ? { thinkingConfig: thinking } : {}),
      },
    };
    const ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), cfg.timeoutMs ?? 120_000);
    let res: Response;
    let text: string;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      text = await res.text();
    } catch (e) {
      if (attempt + 1 < maxAttempts) {
        await sleep(retryDelayMs(null, attempt, null));
        continue;
      }
      throw new RequestError(
        ctrl.signal.aborted ? 'Gemini request timed out' : `Gemini request failed: ${e instanceof Error ? e.message : String(e)}`
      );
    } finally {
      clearTimeout(timeout);
    }

    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* non-JSON error page */
    }
    if (!res.ok) {
      const message = (json as { error?: { message?: string } })?.error?.message ?? text.slice(0, 200);
      // Families accept different thinking knobs — step down the ladder and retry.
      if (res.status === 400 && /thinking/i.test(message) && stepDownThinking(model, step)) {
        attempt--;
        continue;
      }
      const quotaIds = JSON.stringify((json as { error?: { details?: unknown } })?.error?.details ?? '');
      const perDay = /per.?day|daily/i.test(message) || /PerDay/.test(quotaIds);
      const freeTier = /FreeTier|free_tier/.test(quotaIds);
      const retryable = (res.status === 429 && !perDay) || res.status >= 500;
      const overloaded = res.status === 503 || res.status === 429;
      // With other models available, hand back quickly and let callCloud route around
      // this one: a 429 rests the model for the server's retryDelay, a 5xx gets one retry.
      const limit = canFailOver ? (res.status === 429 ? 1 : 2) : maxAttempts;
      const serverDelay = retryDelayMs(json, attempt, res.headers.get('retry-after'));
      if (retryable && attempt + 1 < limit) {
        await sleep(Math.min(serverDelay, canFailOver ? 2000 : 60_000));
        continue;
      }
      const unusable = res.status === 404 || perDay;
      throw new RequestError(
        `Gemini HTTP ${res.status}: ${message.slice(0, 200)}`,
        res.status === 401 || res.status === 403 || (unusable && !canFailOver),
        overloaded || (unusable && canFailOver),
        undefined,
        unusable ? Infinity : res.status === 429 ? serverDelay : 30_000,
        freeTier
      );
    }

    const data = json as {
      candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
      promptFeedback?: { blockReason?: string };
    };
    if (debug) {
      // eslint-disable-next-line no-console
      console.error('[LLM-DEBUG] gemini usage:', JSON.stringify(data.usageMetadata), 'finish:', data.candidates?.[0]?.finishReason);
    }
    const cand = data.candidates?.[0];
    const out = (cand?.content?.parts ?? [])
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text)
      .join('');
    const usage: CallResult = {
      text: out,
      inputTokens: data.usageMetadata?.promptTokenCount,
      outputTokens: data.usageMetadata?.candidatesTokenCount,
      thinkingTokens: data.usageMetadata?.thoughtsTokenCount,
    };
    if (!out) {
      throw new RequestError(
        `Gemini returned no text (${data.promptFeedback?.blockReason ?? cand?.finishReason ?? 'unknown reason'})`,
        false,
        false,
        usage
      );
    }
    return usage;
  }
}

function applySummary(fc: FileContext, s: ParsedSummary | CacheEntry, tag: string): FileContext {
  const roleTags = (fc.tags ?? []).filter((t) => t.startsWith('role:'));
  const tags = [...new Set([...roleTags, ...(s.tags ?? [])])];
  return mergeDiagnostics(
    {
      ...fc,
      purpose: s.purpose || fc.purpose,
      summary: s.summary || fc.summary,
      tags: tags.length ? tags : undefined,
      risks: s.risks ?? fc.risks,
      entrypoints: s.entrypoints ?? fc.entrypoints,
      relatedConcerns: ('relatedConcerns' in s ? s.relatedConcerns : undefined) ?? fc.relatedConcerns,
    },
    tag
  );
}

const DEFAULT_FALLBACKS: Partial<Record<Provider, string[]>> = {
  // Separate capacity pools: a cheaper sibling, then a different family.
  gemini: ['gemini-3.1-flash-lite', 'gemini-3-flash-preview'],
};

interface CallContext {
  cfg: LlmConfig;
  provider: Provider;
  /** Configured model — used for cache keys so failover doesn't invalidate the cache */
  model: string;
  /** Model that served the latest request */
  active: string;
  /** Preferred model first, then fallbacks */
  fallbacks: string[];
  /** Per-model "don't send before" timestamps (Infinity = unusable this run) */
  cooldownUntil: Map<string, number>;
  /** Fallback models already announced to the user */
  announced: Set<string>;
  lastRouteError?: string;
  /** A free-tier quota was hit — requests on this key aren't billed */
  freeTier: boolean;
  key?: string;
  opts: SummarizeOptions;
  usage: TokenUsage;
  /** Successful requests per model actually used */
  modelsUsed: Record<string, number>;
  cost: { value: number; estimated: boolean };
  onFailover?: (from: string, to: string, reason: string) => void;
}

function track(ctx: CallContext, r: CallResult, model: string): string {
  ctx.usage.requests++;
  ctx.usage.inputTokens += r.inputTokens ?? 0;
  ctx.usage.outputTokens += r.outputTokens ?? 0;
  ctx.usage.thinkingTokens += r.thinkingTokens ?? 0;
  ctx.modelsUsed[model] = (ctx.modelsUsed[model] ?? 0) + 1;
  const c = costOf(
    { requests: 1, inputTokens: r.inputTokens ?? 0, outputTokens: r.outputTokens ?? 0, thinkingTokens: r.thinkingTokens ?? 0 },
    model
  );
  ctx.cost.value += c.value;
  ctx.cost.estimated ||= c.estimated;
  return r.text;
}

/** Give up on a single request after waiting this long for any model to free up. */
const MAX_ROUTING_WAIT_MS = 5 * 60_000;

/**
 * Send to the first model in the chain that isn't resting. A rate-limited or
 * overloaded model rests for the server-suggested delay and then gets traffic
 * again, so per-model quotas are pooled while the preferred model stays first.
 */
async function callCloud(ctx: CallContext, prompt: string, batch: number): Promise<string> {
  const { cfg, provider, key } = ctx;
  // Gemini counts any thinking against maxOutputTokens, so leave headroom.
  const maxOut = batch > 1 ? 400 * batch + 600 : 1200;
  if (!key) throw new RequestError(`${apiKeyEnvVar(provider)} is not set`, true);
  let waited = 0;
  for (;;) {
    const now = Date.now();
    const restingUntil = (m: string) => ctx.cooldownUntil.get(m) ?? 0;
    const model = ctx.fallbacks.find((m) => restingUntil(m) <= now);
    if (!model) {
      const soonest = Math.min(...ctx.fallbacks.map(restingUntil));
      if (!Number.isFinite(soonest)) {
        throw new RequestError(`No configured model is available (${ctx.lastRouteError ?? 'all unavailable'})`, true);
      }
      const wait = Math.max(250, soonest - now);
      if (waited + wait > MAX_ROUTING_WAIT_MS) {
        throw new RequestError(`Rate-limited on every configured model for ${Math.round(waited / 1000)}s`, true);
      }
      await sleep(wait);
      waited += wait;
      continue;
    }
    const canFailOver = ctx.fallbacks.some((m) => m !== model && restingUntil(m) !== Infinity);
    try {
      let result: CallResult;
      if (provider === 'gemini') {
        const schema = batch > 1 ? GEMINI_BATCH_SCHEMA : GEMINI_SINGLE_SCHEMA;
        result = await callGemini(cfg, key, model, prompt, schema, maxOut, ctx.opts.debugLlm === true, canFailOver);
      } else if (provider === 'anthropic') {
        result = await callAnthropic(cfg, key, model, prompt, maxOut);
      } else {
        result = await callOpenAI(cfg, key, model, prompt);
      }
      if (model !== ctx.model && !ctx.announced.has(model)) {
        ctx.announced.add(model);
        ctx.onFailover?.(ctx.model, model, ctx.lastRouteError ?? 'unavailable');
      }
      ctx.active = model;
      return track(ctx, result, model);
    } catch (e) {
      if (e instanceof RequestError && e.billed) track(ctx, e.billed, model);
      if (e instanceof RequestError && e.freeTier) ctx.freeTier = true;
      if (e instanceof RequestError && e.overloaded && canFailOver) {
        ctx.cooldownUntil.set(model, Date.now() + (e.retryAfterMs ?? 30_000));
        if (model === ctx.model) ctx.lastRouteError = e.message;
        continue;
      }
      throw e;
    }
  }
}

function newUsage(): TokenUsage {
  return { requests: 0, inputTokens: 0, outputTokens: 0, thinkingTokens: 0 };
}

function contextFor(opts: SummarizeOptions, usage = newUsage()): CallContext {
  const cfg = opts.config.llm!;
  const provider = resolveProvider(cfg);
  const model = resolveModel(cfg);
  const extra = (cfg.fallbackModels ?? DEFAULT_FALLBACKS[provider] ?? []).filter((m) => m && m !== model);
  return {
    cfg,
    provider,
    model,
    active: model,
    fallbacks: [model, ...new Set(extra)],
    cooldownUntil: new Map(),
    announced: new Set(),
    freeTier: false,
    key: resolveApiKey(provider, opts),
    opts,
    usage,
    modelsUsed: {},
    cost: { value: 0, estimated: false },
    onFailover: opts.onFailover,
  };
}

function inputBudget(cfg: LlmConfig, provider: Provider): number {
  return cfg.maxInputChars ?? (provider === 'ollama' ? 6_000 : 12_000);
}

async function summarizeOne(ctx: CallContext, fc: FileContext, content: string): Promise<FileContext> {
  const { cfg, provider, model } = ctx;
  const cloud = provider !== 'ollama';
  const prompt = buildPrompt(fc, content, inputBudget(cfg, provider), cloud);
  const debug = ctx.opts.debugLlm === true;

  let raw = cloud
    ? await callCloud(ctx, prompt, 1)
    : track(ctx, await callOllama(cfg, model, prompt, ctx.opts.ollamaSchemaFormat === true, debug), model);
  if (debug) {
    // eslint-disable-next-line no-console
    console.error(`[LLM-DEBUG] ${fc.filePath} response (first 400 chars):`, raw.slice(0, 400));
  }
  let parsed = parseSummaryJson(raw);
  if (!parsed && cloud) {
    raw = await callCloud(ctx, `${prompt}\n\nYour previous reply was not valid JSON. Reply with the JSON object only.`, 1);
    parsed = parseSummaryJson(raw);
  }
  if (!parsed) return mergeDiagnostics(fc, 'llm:parse-error');
  return applySummary(fc, parsed, `llm:${provider}`);
}

/**
 * Summarize one file. Provider errors are thrown (callers decide whether to skip);
 * an unparseable reply returns the parser summary tagged `llm:parse-error`.
 */
export async function summarizeFileContext(
  fc: FileContext,
  content: string,
  opts: SummarizeOptions
): Promise<FileContext> {
  if (opts.skipLlm || opts.dryRun) return mergeDiagnostics(fc, 'llm:skipped');
  return summarizeOne(contextFor(opts), fc, content);
}

// ---------------------------------------------------------------------------
// Batch
// ---------------------------------------------------------------------------

async function mapWithConcurrency(
  n: number,
  limit: number,
  worker: (index: number) => Promise<void>
): Promise<void> {
  let next = 0;
  const run = async (): Promise<void> => {
    while (true) {
      const i = next++;
      if (i >= n) return;
      await worker(i);
    }
  };
  const workers = Math.min(Math.max(1, limit), n);
  await Promise.all(Array.from({ length: workers }, () => run()));
}

/** Files too small or too mechanical for an LLM to add anything over the parser. */
export function isTrivialForLlm(fc: FileContext, content: string): boolean {
  const role = (fc.tags ?? []).find((t) => t.startsWith('role:'));
  if (role === 'role:barrel') return true;
  const meaningful = content
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^(\/\/|#|\*|\/\*|\*\/|import\b|export \* from|from \S+ import|package\b|['"]use )/.test(l));
  return meaningful.length <= 4 || content.trim().length < 160;
}

interface Todo {
  index: number;
  fc: FileContext;
  content: string;
  key: string;
  /** Characters this file contributes to a prompt (after excerpting) */
  size: number;
}

/** Group small files into multi-file requests; big files go alone. */
export function planBatches<T extends { size: number }>(items: T[], maxFiles: number, maxChars: number): T[][] {
  const batches: T[][] = [];
  let cur: T[] = [];
  let curChars = 0;
  for (const it of items) {
    if (maxFiles <= 1 || it.size > maxChars / 2) {
      batches.push([it]);
      continue;
    }
    if (cur.length && (cur.length >= maxFiles || curChars + it.size > maxChars)) {
      batches.push(cur);
      cur = [];
      curChars = 0;
    }
    cur.push(it);
    curChars += it.size;
  }
  if (cur.length) batches.push(cur);
  return batches;
}

export interface SummaryPlan {
  cached: number;
  trivial: number;
  todo: number;
  /** Requests a run would make (after batching) */
  requests: number;
  /** Characters that would be sent for `todo` files (after excerpting) */
  inputChars: number;
}

function batchSettings(cfg: LlmConfig, provider: Provider): { files: number; chars: number } {
  if (provider === 'ollama') return { files: 1, chars: 0 };
  // 48k chars keeps every excerpt (≤ maxInputChars + header) batchable: fewer requests
  // matters most on rate-limited (free-tier) keys, and the model handles it well.
  return { files: Math.max(1, cfg.batchSize ?? 8), chars: cfg.batchChars ?? 48_000 };
}

const PROMPT_OVERHEAD_CHARS = 1100;

/** What a run would do (for `--dry-run` and the cost prompt). */
export function planSummaries(
  contexts: FileContext[],
  readContent: (rel: string) => string,
  config: CodeContextConfig,
  projectRoot: string
): SummaryPlan {
  const cfg = config.llm!;
  const provider = resolveProvider(cfg);
  const model = resolveModel(cfg);
  const budget = inputBudget(cfg, provider);
  const cache = loadCache(projectRoot);
  const plan: SummaryPlan = { cached: 0, trivial: 0, todo: 0, requests: 0, inputChars: 0 };
  const sizes: { size: number }[] = [];
  for (const fc of contexts) {
    if (cache.entries[cacheKey(fc, model, provider)]) {
      plan.cached++;
      continue;
    }
    let content = '';
    try {
      content = readContent(fc.filePath);
    } catch {
      /* unreadable */
    }
    if (cfg.skipTrivial !== false && isTrivialForLlm(fc, content)) {
      plan.trivial++;
      continue;
    }
    plan.todo++;
    const size = Math.min(content.length, budget) + 400;
    sizes.push({ size });
    plan.inputChars += size;
  }
  const { files, chars } = batchSettings(cfg, provider);
  plan.requests = planBatches(sizes, files, chars).length;
  plan.inputChars += plan.requests * PROMPT_OVERHEAD_CHARS;
  return plan;
}

export function costOf(usage: TokenUsage, model: string): { value: number; estimated: boolean } {
  const { price, known } = priceFor(model);
  const value =
    (usage.inputTokens / 1e6) * price[0] + ((usage.outputTokens + usage.thinkingTokens) / 1e6) * price[1];
  return { value, estimated: !known };
}

export async function summarizeFiles(
  contexts: FileContext[],
  readContent: (rel: string) => string,
  opts: SummarizeOptions
): Promise<{ contexts: FileContext[]; stats: SummarizeStats }> {
  const ctx = contextFor(opts);
  const { cfg, provider, model } = ctx;
  const stats: SummarizeStats = {
    provider,
    model,
    llm: 0,
    cached: 0,
    trivial: 0,
    failed: 0,
    skipped: 0,
    usage: ctx.usage,
    modelsUsed: ctx.modelsUsed,
  };

  if (opts.skipLlm || opts.dryRun) {
    stats.skipped = contexts.length;
    return { contexts: contexts.map((fc) => mergeDiagnostics(fc, 'llm:skipped')), stats };
  }

  const cache = loadCache(opts.projectRoot);
  const used: Record<string, CacheEntry> = {};
  const total = contexts.length;
  const out: FileContext[] = new Array(total);
  const concurrency = Math.max(1, cfg.maxConcurrency ?? (provider === 'ollama' ? 2 : provider === 'gemini' ? 4 : 6));
  const skipOnError = cfg.skipOnError !== false;
  const budget = inputBudget(cfg, provider);
  let finished = 0;
  let consecutiveFailures = 0;
  let dirty = 0;
  let lastFlush = Date.now();
  let fatal: unknown = null;

  const flush = (force = false) => {
    if (!dirty) return;
    if (!force && dirty < 20 && Date.now() - lastFlush < 5000) return;
    try {
      saveCache(opts.projectRoot, { entries: { ...cache.entries, ...used } });
    } catch {
      /* cache is best-effort */
    }
    dirty = 0;
    lastFlush = Date.now();
  };

  const done = (i: number, fc: FileContext, fromCache: boolean) => {
    out[i] = fc;
    finished++;
    opts.onProgress?.(finished, total, fc.filePath, fromCache);
  };

  // Cache hits and trivial files finish immediately; the rest become LLM work.
  const todo: Todo[] = [];
  for (let i = 0; i < total; i++) {
    const fc = contexts[i];
    const key = cacheKey(fc, model, provider);
    const hit = cache.entries[key];
    if (hit) {
      used[key] = hit;
      stats.cached++;
      done(i, applySummary(fc, hit, 'llm:cached'), true);
      continue;
    }
    let content = '';
    try {
      content = readContent(fc.filePath);
    } catch {
      content = '';
    }
    if (cfg.skipTrivial !== false && isTrivialForLlm(fc, content)) {
      stats.trivial++;
      done(i, mergeDiagnostics(fc, 'llm:trivial'), true);
      continue;
    }
    todo.push({ index: i, fc, content, key, size: Math.min(content.length, budget) + 400 });
  }

  const succeed = (t: Todo, next: FileContext) => {
    stats.llm++;
    used[t.key] = {
      summary: next.summary,
      purpose: next.purpose,
      tags: next.tags?.filter((x) => !x.startsWith('role:')),
      risks: next.risks,
      entrypoints: next.entrypoints,
      relatedConcerns: next.relatedConcerns,
    };
    dirty++;
    flush();
    done(t.index, next, false);
  };

  const onError = (e: unknown, items: Todo[]) => {
    const msg = e instanceof Error ? e.message : String(e);
    stats.failed += items.length;
    stats.lastError = msg;
    if (!skipOnError) fatal = e;
    else if (e instanceof RequestError && (e.fatal || ++consecutiveFailures >= 3) && !stats.aborted) {
      // Provider down / misconfigured / out of quota — stop instead of failing every file slowly.
      stats.aborted = msg;
    }
    for (const t of items) done(t.index, mergeDiagnostics(t.fc, 'llm:error'), false);
  };

  const runOne = async (t: Todo) => {
    try {
      const next = await summarizeOne(ctx, t.fc, t.content);
      consecutiveFailures = 0;
      if ((next.diagnostics ?? []).includes(`llm:${provider}`)) succeed(t, next);
      else {
        stats.failed++;
        stats.lastError = 'model returned invalid JSON';
        done(t.index, next, false);
      }
    } catch (e) {
      onError(e, [t]);
    }
  };

  const { files: batchFiles, chars: batchChars } = batchSettings(cfg, provider);
  const batches = planBatches(todo, batchFiles, batchChars);

  const runBatch = async (b: number) => {
    const items = batches[b];
    if (stats.aborted || fatal) {
      stats.skipped += items.length;
      for (const t of items) done(t.index, mergeDiagnostics(t.fc, 'llm:skipped'), true);
      return;
    }
    if (items.length === 1) {
      await runOne(items[0]);
      return;
    }
    let results: (ParsedSummary | null)[];
    try {
      const raw = await callCloud(ctx, buildBatchPrompt(items, budget), items.length);
      results = parseBatchJson(raw, items.map((t) => t.fc.filePath));
      consecutiveFailures = 0;
    } catch (e) {
      if (e instanceof RequestError && e.fatal) {
        onError(e, items);
        return;
      }
      results = items.map(() => null);
    }
    // Anything the batch reply missed gets its own request.
    for (let k = 0; k < items.length; k++) {
      const r = results[k];
      if (r) succeed(items[k], applySummary(items[k].fc, r, `llm:${provider}`));
      else if (stats.aborted || fatal) {
        stats.skipped++;
        done(items[k].index, mergeDiagnostics(items[k].fc, 'llm:skipped'), true);
      } else await runOne(items[k]);
    }
  };

  try {
    await mapWithConcurrency(batches.length, concurrency, runBatch);
  } finally {
    // On full runs keep only entries for current files so the cache doesn't grow forever.
    const prune = opts.pruneCache === true && !stats.aborted && !fatal;
    try {
      if (dirty || prune) {
        saveCache(opts.projectRoot, { entries: prune ? used : { ...cache.entries, ...used } });
      }
    } catch {
      /* cache is best-effort */
    }
  }
  if (fatal) throw fatal;
  if (provider !== 'ollama' && ctx.usage.requests > 0) stats.costUsd = { ...ctx.cost };
  if (ctx.freeTier) stats.freeTier = true;
  return { contexts: out, stats };
}

/** Rough USD estimate for cloud providers (order-of-magnitude). */
export function estimateCostUsd(
  fileCount: number,
  avgCharsPerFile = 4000
): {
  low: number;
  high: number;
  approxTokens: number;
} {
  return estimateCostFromChars(fileCount * avgCharsPerFile, fileCount);
}

/** Cost range for sending `inputChars` and getting ~180 output tokens per file. */
export function estimateCostFromChars(
  inputChars: number,
  fileCount: number,
  model?: string
): { low: number; high: number; approxTokens: number; knownPrice: boolean } {
  const approxTokens = Math.ceil(inputChars / 3.6);
  const { price, known } = priceFor(model ?? '');
  const outTokens = fileCount * 180;
  const low = (approxTokens / 1e6) * price[0] + (outTokens / 1e6) * price[1];
  return { low, high: low * (known ? 1.4 : 2.5), approxTokens, knownPrice: known };
}

export async function testOllamaOnFirstFile(
  projectRoot: string,
  config: CodeContextConfig
): Promise<void> {
  const { scanProject } = await import('../parser/fileScanner');
  const { parseFileContent } = await import('../parser/astParser');
  const { files } = await scanProject(projectRoot, {});
  if (files.length === 0) {
    // eslint-disable-next-line no-console
    console.error('No source files found.');
    return;
  }
  const first = files.find((f) => f.size > 400) ?? files[0];
  const content = fs.readFileSync(first.absPath, 'utf-8');
  const fc = parseFileContent(first.relPath, content);
  const cfg = config.llm!;
  const provider = resolveProvider(cfg);
  const model = resolveModel(cfg);
  let schema = false;
  if (provider === 'ollama') {
    const probe = await probeOllama(cfg.ollamaUrl ?? 'http://localhost:11434', model);
    // eslint-disable-next-line no-console
    console.error(
      `Ollama: ${probe.reachable ? `reachable (v${probe.version ?? '?'})` : 'NOT reachable'} · model ${model}: ${
        probe.hasModel ? 'installed' : `missing (installed: ${probe.models.join(', ') || 'none'})`
      }`
    );
    schema = probe.supportsSchema;
  }
  // eslint-disable-next-line no-console
  console.error(`Testing ${provider}/${model} on: ${fc.filePath}`);
  const t0 = Date.now();
  const ctx = contextFor({ config, projectRoot, debugLlm: true, ollamaSchemaFormat: schema });
  const out = await summarizeOne(ctx, fc, content);
  // eslint-disable-next-line no-console
  console.error(
    `Took ${((Date.now() - t0) / 1000).toFixed(1)}s · tokens in ${ctx.usage.inputTokens} / out ${ctx.usage.outputTokens}` +
      (ctx.usage.thinkingTokens ? ` / thinking ${ctx.usage.thinkingTokens}` : '')
  );
  // eslint-disable-next-line no-console
  console.error('Final diagnostics:', out.diagnostics);
  // eslint-disable-next-line no-console
  console.error('Final purpose:', out.purpose);
  // eslint-disable-next-line no-console
  console.error('Final summary:', out.summary);
}
