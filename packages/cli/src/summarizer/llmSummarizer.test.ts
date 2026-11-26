import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { FileContext } from '@codecontext/core';
import {
  buildExcerpt,
  geminiThinkingConfig,
  parseBatchJson,
  parseSummaryJson,
  planBatches,
  summarizeFiles,
  resolveModel,
} from './llmSummarizer';

function fc(filePath: string): FileContext {
  return {
    filePath,
    language: 'TypeScript',
    purpose: 'parser purpose',
    exports: ['x'],
    imports: [],
    functions: ['x'],
    dependencies: [],
    dbAccess: [],
    apiUsage: [],
    summary: 'parser summary',
    contentHash: `hash-${filePath}`,
    tags: ['role:module'],
  };
}

const CODE = [
  'export function x(a: number): number {',
  '  const doubled = a * 2;',
  '  if (doubled > 100) throw new Error(`too large: ${doubled}`);',
  '  return doubled + 1;',
  '}',
  'export const y = (s: string) => s.trim().toLowerCase();',
  'export const z = { retries: 3, timeoutMs: 1000 };',
  '',
].join('\n');

describe('response parsing', () => {
  it('tolerates fences and leading prose; rejects echoed templates', () => {
    expect(parseSummaryJson('Sure!\n```json\n{"purpose":"Parses args.","summary":"Defines parse()."}\n```')).toMatchObject({
      purpose: 'Parses args.',
      summary: 'Defines parse().',
    });
    expect(parseSummaryJson('{"purpose":"one sentence","summary":"2-3 sentences"}')).toBeNull();
    expect(parseSummaryJson('not json')).toBeNull();
  });

  it('maps batch replies by path, falling back to position', () => {
    const byPath = parseBatchJson(
      '{"files":[{"path":"b.ts","purpose":"B","summary":"bee"},{"path":"a.ts","purpose":"A","summary":"ay"}]}',
      ['a.ts', 'b.ts', 'c.ts']
    );
    expect(byPath.map((r) => r?.purpose ?? null)).toEqual(['A', 'B', null]);
    const byPos = parseBatchJson('{"files":[{"purpose":"A","summary":"ay"},{"purpose":"B","summary":"bee"}]}', ['a.ts', 'b.ts']);
    expect(byPos.map((r) => r?.purpose)).toEqual(['A', 'B']);
  });
});

describe('prompt shaping', () => {
  it('keeps declarations from the tail of long files', () => {
    const body = Array.from({ length: 400 }, (_, i) => `  const v${i} = ${i};`).join('\n');
    const src = `import a from 'a';\n${body}\nexport function lateApi() {}\n`;
    const { text, truncated } = buildExcerpt(src, 2000);
    expect(truncated).toBe(true);
    expect(text.length).toBeLessThanOrEqual(2100);
    expect(text).toContain('export function lateApi()');
    expect(text).toMatch(/lines omitted/);
  });

  it('groups small files (packing across big ones) and isolates large ones', () => {
    const sizes = [100, 200, 9000, 100, 100, 100].map((size) => ({ size }));
    expect(planBatches(sizes, 3, 10_000).map((b) => b.map((x) => x.size))).toEqual([
      [9000],
      [100, 200, 100],
      [100, 100],
    ]);
    expect(planBatches(sizes, 1, 10_000)).toHaveLength(6);
  });

  it('picks provider defaults and minimal thinking', () => {
    expect(resolveModel({ provider: 'gemini', model: 'codellama' })).toBe('gemini-3.5-flash-lite');
    expect(resolveModel({ provider: 'gemini', model: 'gemini-3.8-flash' })).toBe('gemini-3.8-flash');
    expect(geminiThinkingConfig('gemini-2.5-flash')).toEqual({ thinkingBudget: 0 });
    expect(geminiThinkingConfig('gemini-3.1-flash-lite')).toEqual({ thinkingLevel: 'minimal' });
  });
});

describe('summarizeFiles with Gemini (mocked fetch)', () => {
  let root: string;
  let calls: { model: string; body: { contents: { parts: { text: string }[] }[]; generationConfig: Record<string, unknown> } }[];

  const geminiOk = (text: string) =>
    new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200, thoughtsTokenCount: 0 },
      }),
      { status: 200 }
    );

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-llm-'));
    calls = [];
    process.env.GEMINI_API_KEY = 'test-key';
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.GEMINI_API_KEY;
    fs.rmSync(root, { recursive: true, force: true });
  });

  const config = (extra: Record<string, unknown> = {}) => ({
    version: 1,
    llm: { provider: 'gemini' as const, model: 'gemini-3.1-flash-lite', ...extra },
  });

  it('batches files into one request, tracks cost, and reuses the cache', async () => {
    vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
      const body = JSON.parse(init.body);
      calls.push({ model: /models\/([^:]+)/.exec(url)![1], body });
      const prompt: string = body.contents[0].parts[0].text;
      const paths = [...prompt.matchAll(/^File: (.+)$/gm)].map((m) => m[1]);
      return geminiOk(JSON.stringify({ files: paths.map((p) => ({ path: p, purpose: `P ${p}`, summary: `S ${p}` })) }));
    });
    const files = ['a.ts', 'b.ts', 'c.ts'].map(fc);
    const first = await summarizeFiles(files, () => CODE, { config: config(), projectRoot: root });
    expect(calls).toHaveLength(1);
    expect(calls[0].body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'minimal' });
    expect(first.stats).toMatchObject({ llm: 3, failed: 0 });
    expect(first.contexts.map((c) => c.purpose)).toEqual(['P a.ts', 'P b.ts', 'P c.ts']);
    expect(first.contexts[0].tags).toContain('role:module');
    // 1000 in × $0.25/M + 200 out × $1.50/M
    expect(first.stats.costUsd?.value).toBeCloseTo(0.00055, 6);

    const second = await summarizeFiles(files, () => CODE, { config: config(), projectRoot: root });
    expect(calls).toHaveLength(1);
    expect(second.stats).toMatchObject({ llm: 0, cached: 3 });
  });

  it('fails over to the next model when the primary is overloaded', async () => {
    vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
      const model = /models\/([^:]+)/.exec(url)![1];
      calls.push({ model, body: JSON.parse(init.body) });
      if (model === 'gemini-3.1-flash-lite') {
        return new Response(JSON.stringify({ error: { code: 503, message: 'high demand' } }), { status: 503 });
      }
      return geminiOk('{"purpose":"Fallback purpose.","summary":"Fallback summary."}');
    });
    const switched: string[] = [];
    const out = await summarizeFiles([fc('a.ts')], () => CODE, {
      config: config({ fallbackModels: ['gemini-3.5-flash-lite'] }),
      projectRoot: root,
      onFailover: (from, to) => switched.push(`${from}->${to}`),
    });
    expect(switched).toEqual(['gemini-3.1-flash-lite->gemini-3.5-flash-lite']);
    expect(out.stats).toMatchObject({ llm: 1, failed: 0 });
    expect(out.stats.modelsUsed).toEqual({ 'gemini-3.5-flash-lite': 1 });
  }, 20_000);

  it('steps down the thinking ladder when a model rejects a level', async () => {
    vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
      const body = JSON.parse(init.body);
      calls.push({ model: 'x', body });
      if (body.generationConfig.thinkingConfig?.thinkingLevel === 'minimal') {
        return new Response(JSON.stringify({ error: { code: 400, message: 'Thinking level MINIMAL is not supported' } }), {
          status: 400,
        });
      }
      return geminiOk('{"purpose":"Ok.","summary":"Fine."}');
    });
    const out = await summarizeFiles([fc('a.ts')], () => CODE, {
      config: config({ model: 'gemini-9-test-flash', fallbackModels: [] }),
      projectRoot: root,
    });
    expect(out.stats.llm).toBe(1);
    expect(calls.map((c) => c.body.generationConfig.thinkingConfig)).toEqual([
      { thinkingLevel: 'minimal' },
      { thinkingLevel: 'low' },
    ]);
  });

  it('aborts quickly on auth errors instead of failing every file', async () => {
    vi.stubGlobal('fetch', async () => {
      calls.push({ model: 'x', body: { contents: [], generationConfig: {} } });
      return new Response(JSON.stringify({ error: { code: 403, message: 'API key not valid' } }), { status: 403 });
    });
    const files = Array.from({ length: 20 }, (_, i) => fc(`f${i}.ts`));
    const out = await summarizeFiles(files, () => CODE.repeat(40), {
      config: config({ batchSize: 1, maxConcurrency: 1, fallbackModels: [] }),
      projectRoot: root,
    });
    expect(out.stats.aborted).toMatch(/403/);
    expect(calls.length).toBe(1);
    expect(out.stats.skipped).toBe(19);
    expect(out.contexts.every((c) => c.summary === 'parser summary')).toBe(true);
  });
});
