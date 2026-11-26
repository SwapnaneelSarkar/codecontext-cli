/**
 * Regression tests for bugs found in code review of the accuracy/perf rewrite.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parseFileContent, parseProjectFiles } from './parser/astParser';
import { extractTsJsTree, treeSitterAvailable } from './parser/treeSitterExtract';
import { extractGo, extractPython } from './parser/regexExtract';
import { stripComments } from './parser/sourceText';
import { scanProject } from './parser/fileScanner';
import { mapDependencies } from './parser/dependencyMapper';
import { parseSummaryJson, summarizeFiles } from './summarizer/llmSummarizer';
import { formatMs } from './utils/ui';
import type { FileContext } from '@codecontext/core';

function tmpProject(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-reg-'));
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
  }
  return root;
}

async function resolveIn(root: string) {
  const scan = await scanProject(root);
  const { contexts } = await parseProjectFiles(scan.files, root, { writeCache: false });
  return mapDependencies(contexts, root, scan.manifests).map;
}

const roots: string[] = [];
afterAll(() => roots.forEach((r) => fs.rmSync(r, { recursive: true, force: true })));

describe('parser robustness', () => {
  (treeSitterAvailable() ? it : it.skip)(
    'does not hang on input that loops tree-sitter; falls back to regex',
    () => {
      const t0 = Date.now();
      const src = "const el = <t /s>[n}d]_'''=";
      expect(extractTsJsTree(src, 'tsx')).toBeNull();
      expect(Date.now() - t0).toBeLessThan(5000);
      const fc = parseFileContent('src/bad.tsx', src);
      expect(fc.diagnostics).toContain('parser:regex');
      // The parser is reset and keeps working for the next file.
      expect(extractTsJsTree('export const ok = 1;', 'tsx')!.exports).toEqual(['ok']);
    },
    15_000
  );

  it('"/*" inside JSX text does not blank the rest of the file', () => {
    const src = `export function Help() {\n  return <p>Put files in src/*.ts</p>;\n}\nexport async function load() { return prisma.user.findMany(); }\n`;
    expect(parseFileContent('src/Help.tsx', src).dbAccess).toEqual(['prisma']);
    // The lexer fallback treats an unterminated /* as text, too.
    expect(stripComments('a = "x" /* no end\nb = 1', 'js')).toContain('b = 1');
  });

  it('keeps Python methods after a multi-line string closing at column 0', () => {
    const e = extractPython(`class Repo:\n    def query(self):\n        sql = """\nSELECT 1\n"""\n        return sql\n\n    def save(self):\n        pass\n`);
    expect(e.functions).toEqual(['Repo.query', 'Repo.save']);
  });

  it('does not export Go struct-literal fields from var blocks', () => {
    const e = extractGo('package x\n\nvar (\n\tDefaultConfig = Config{\n\t\tTimeout: 5,\n\t}\n)\n');
    expect(e.exports).toEqual(['DefaultConfig']);
  });

  it('honors a nested .gitignore that re-includes a file', async () => {
    const root = tmpProject({
      '.gitignore': '*.gen.ts\n',
      'src/gen/.gitignore': '!keep.gen.ts\n',
      'src/gen/keep.gen.ts': 'export const a = 1;',
      'src/gen/drop.gen.ts': 'export const b = 1;',
    });
    roots.push(root);
    const { files } = await scanProject(root);
    expect(files.map((f) => f.relPath)).toEqual(['src/gen/keep.gen.ts']);
  });
});

describe('import resolution', () => {
  it('a catch-all "*" alias still lets npm packages resolve as external', async () => {
    const root = tmpProject({
      'tsconfig.json': '{ "compilerOptions": { "baseUrl": ".", "paths": { "*": ["src/types/*"] } } }',
      'src/a.ts': "import React from 'react';\nimport fp from 'lodash/fp';\nimport { T } from 'shapes';",
      'src/types/shapes.ts': 'export type T = 1;',
    });
    roots.push(root);
    const r = (await resolveIn(root)).get('src/a.ts')!;
    expect(r.externals.sort()).toEqual(['lodash', 'react']);
    expect(r.resolved).toEqual(['src/types/shapes.ts']);
  });

  it('inherited paths resolve against a child baseUrl', async () => {
    const root = tmpProject({
      'tsconfig.base.json': '{ "compilerOptions": { "paths": { "@lib/*": ["./src/lib/*"] } } }',
      'app/tsconfig.json': '{ "extends": "../tsconfig.base.json", "compilerOptions": { "baseUrl": "." } }',
      'app/src/main.ts': "import { x } from '@lib/x';",
      'app/src/lib/x.ts': 'export const x = 1;',
    });
    roots.push(root);
    expect((await resolveIn(root)).get('app/src/main.ts')!.resolved).toEqual(['app/src/lib/x.ts']);
  });

  it("treats '.' and '..' as directories", async () => {
    const root = tmpProject({
      'src/utils.ts': 'export const wrong = 1;',
      'src/utils/index.ts': 'export const right = 1;',
      'src/utils/a.ts': "import { right } from '.';",
    });
    roots.push(root);
    expect((await resolveIn(root)).get('src/utils/a.ts')!.resolved).toEqual(['src/utils/index.ts']);
  });
});

describe('summarizer', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.GEMINI_API_KEY;
  });

  const code = Array.from({ length: 12 }, (_, i) => `export function f${i}(a: number) { return a * ${i} + 1; }`).join('\n');
  const fc = (p: string): FileContext => ({
    filePath: p, language: 'TypeScript', purpose: 'p', exports: [], imports: [], functions: [],
    dependencies: [], dbAccess: [], apiUsage: [], summary: 's', contentHash: `h-${p}`,
  });
  const ok = (text: string, thoughts = 0) =>
    new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, thoughtsTokenCount: thoughts },
    }), { status: 200 });

  it('accepts real summaries that start with words like "Todo"', () => {
    expect(parseSummaryJson('{"purpose":"Todo list store.","summary":"TodoStore keeps items in memory."}')).not.toBeNull();
    expect(parseSummaryJson('{"purpose":"x","summary":"<2-3 sentences>"}')).toBeNull();
  });

  it('steps down thinking once under concurrency (no race to the model default)', async () => {
    process.env.GEMINI_API_KEY = 'k';
    const seen: unknown[] = [];
    vi.stubGlobal('fetch', async (_u: string, init: { body: string }) => {
      const tc = JSON.parse(init.body).generationConfig.thinkingConfig;
      seen.push(tc);
      await new Promise((r) => setTimeout(r, 5));
      if (tc?.thinkingLevel === 'minimal') {
        return new Response(JSON.stringify({ error: { code: 400, message: 'Thinking level MINIMAL is not supported' } }), { status: 400 });
      }
      return ok('{"purpose":"P.","summary":"S."}', tc ? 0 : 500);
    });
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-race-'));
    roots.push(root);
    const out = await summarizeFiles(Array.from({ length: 16 }, (_, i) => fc(`f${i}.ts`)), () => code, {
      config: { version: 1, llm: { provider: 'gemini', model: 'gemini-race-test', batchSize: 1, maxConcurrency: 4, fallbackModels: [] } },
      projectRoot: root,
    });
    expect(out.stats).toMatchObject({ llm: 16, failed: 0 });
    expect(out.stats.usage.thinkingTokens).toBe(0);
    expect(seen.filter((t) => t === undefined || t === null)).toHaveLength(0);
  });

  it('rests a rate-limited model for the server delay, then routes back to it', async () => {
    process.env.GEMINI_API_KEY = 'k';
    let primaryCalls = 0;
    vi.stubGlobal('fetch', async (url: string) => {
      const model = /models\/([^:]+)/.exec(url)![1];
      if (model === 'gemini-primary-test' && primaryCalls++ === 0) {
        return new Response(JSON.stringify({ error: { code: 429, message: 'quota', details: [
          { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier' }] },
          { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '0.3s' },
        ] } }), { status: 429 });
      }
      await new Promise((r) => setTimeout(r, 250));
      return ok('{"purpose":"P.","summary":"S."}');
    });
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-cool-'));
    roots.push(root);
    const routed: string[] = [];
    const out = await summarizeFiles(Array.from({ length: 4 }, (_, i) => fc(`f${i}.ts`)), () => code, {
      config: { version: 1, llm: { provider: 'gemini', model: 'gemini-primary-test', batchSize: 1, maxConcurrency: 1, fallbackModels: ['gemini-backup-test'] } },
      projectRoot: root,
      onFailover: (from, to) => routed.push(`${from}->${to}`),
    });
    expect(out.stats).toMatchObject({ llm: 4, failed: 0, freeTier: true });
    expect(out.stats.modelsUsed['gemini-backup-test']).toBeGreaterThanOrEqual(1);
    // The first primary call was the 429; any primary success means traffic came back to it.
    expect(out.stats.modelsUsed['gemini-primary-test']).toBeGreaterThanOrEqual(1);
    expect(routed).toEqual(['gemini-primary-test->gemini-backup-test']);
  });

  it('counts billed-but-empty replies in usage and cost', async () => {
    process.env.GEMINI_API_KEY = 'k';
    vi.stubGlobal('fetch', async () =>
      new Response(JSON.stringify({
        candidates: [{ content: { parts: [] }, finishReason: 'MAX_TOKENS' }],
        usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 0, thoughtsTokenCount: 50 },
      }), { status: 200 })
    );
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-empty-'));
    roots.push(root);
    const out = await summarizeFiles([fc('a.ts')], () => code, {
      config: { version: 1, llm: { provider: 'gemini', model: 'gemini-3.5-flash-lite', fallbackModels: [] } },
      projectRoot: root,
    });
    expect(out.stats.failed).toBe(1);
    expect(out.stats.usage.requests).toBe(1);
    expect(out.stats.costUsd?.value).toBeGreaterThan(0);
  });
});

describe('ui', () => {
  it('formats durations without "60s"', () => {
    expect(formatMs(119_600)).toBe('2m 0s');
    expect(formatMs(59_700)).toBe('1m 0s');
    expect(formatMs(1_500)).toBe('1.5s');
  });
});
