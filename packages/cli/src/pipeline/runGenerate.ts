import * as fs from 'fs';
import * as path from 'path';
import type { FileContext, IndexStats } from '@codecontext/core';
import { scanProject } from '../parser/fileScanner';
import { clearParseCache, parseProjectFiles } from '../parser/astParser';
import { mapDependencies } from '../parser/dependencyMapper';
import { buildDependencyGraph } from '../graph/graphBuilder';
import { writeContext, type WriteResult } from '../writer/contextWriter';
import { buildFileSummaryFromContext, fileImportFanIn } from '../writer/contextMarkdown';
import { loadProjectConfig } from '../config/loadConfig';
import {
  summarizeFiles,
  estimateCostFromChars,
  probeOllama,
  clearSummaryCache,
  mergeDiagnostics,
  planSummaries,
  resolveModel,
  resolveProvider,
  resolveApiKey,
  apiKeyEnvVar,
  type SummarizeStats,
  type SummaryPlan,
} from '../summarizer/llmSummarizer';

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
  imports: { local: number; resolved: number };
  graph: { nodes: number; edges: number; cycles: string[] };
  summaries: SummarizeStats & { mode: 'llm' | 'skipped' | 'unavailable' | 'declined' };
  write?: WriteResult;
  timings: Partial<Record<Phase, number>>;
  totalMs: number;
  dryRun?: { plan: SummaryPlan; provider: string; model: string; cost?: CostEstimate };
}

function countBy<T>(items: T[], key: (t: T) => string): [string, number][] {
  const m = new Map<string, number>();
  for (const i of items) m.set(key(i), (m.get(key(i)) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

export async function runGenerate(opts: RunGenerateOptions): Promise<GenerateResult> {
  const t0 = performance.now();
  const timings: Partial<Record<Phase, number>> = {};
  let phaseStart = t0;
  const phase = (p: Phase, detail?: ProgressDetail) => {
    opts.onProgress?.(p, detail);
  };
  const endPhase = (p: Phase) => {
    const now = performance.now();
    timings[p] = now - phaseStart;
    phaseStart = now;
  };
  const notice = (level: 'warn' | 'info', msg: string) => opts.onNotice?.(level, msg);

  const targetDir = path.resolve(opts.targetDir);
  if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
    throw new Error(`Not a directory: ${targetDir}`);
  }
  const config = loadProjectConfig(
    targetDir,
    (m) => notice('warn', m),
    (m) => !opts.skipLlm && notice('info', m)
  );
  if (opts.concurrency && config.llm) config.llm.maxConcurrency = opts.concurrency;
  const provider = resolveProvider(config.llm);
  const model = resolveModel(config.llm);

  if (opts.clearCache && !opts.dryRun) {
    clearSummaryCache(targetDir);
    clearParseCache(targetDir);
  }

  // ---- scan
  phase('scan');
  const scan = await scanProject(targetDir, {
    followSymlinks: config.scan?.followSymlinks,
    maxFileSizeKb: config.scan?.maxFileSizeKb,
    exclude: config.exclude,
    include: config.include,
  });
  let files = scan.files;
  const limited = !!opts.maxFiles && opts.maxFiles > 0 && files.length > opts.maxFiles;
  if (limited) files = files.slice(0, opts.maxFiles);
  if (scan.skippedLarge.length) {
    notice(
      'info',
      `Skipped ${scan.skippedLarge.length} file(s) over ${config.scan?.maxFileSizeKb ?? 1024} KB (likely generated): ${scan.skippedLarge
        .slice(0, 3)
        .join(', ')}${scan.skippedLarge.length > 3 ? ', …' : ''}`
    );
  }
  if (files.length === 0) {
    notice('warn', `No source files found in ${targetDir} (TS/JS, Python, Go, Dart).`);
  }
  endPhase('scan');

  // ---- parse
  phase('parse', { done: 0, total: files.length });
  const parsed = await parseProjectFiles(files, targetDir, {
    useCache: !opts.clearCache,
    writeCache: !opts.dryRun,
    keepOtherEntries: limited,
    onProgress: (done, total, file) => phase('parse', { done, total, file }),
  });
  let fileContexts = parsed.contexts;
  endPhase('parse');

  // ---- resolve imports
  phase('resolve');
  const { map: depMap, stats: resolveStats } = mapDependencies(fileContexts, targetDir, scan.manifests);
  fileContexts = fileContexts.map((fc) => {
    const r = depMap.get(fc.filePath);
    if (!r) return fc;
    return { ...fc, importRecords: r.importRecords, dependencies: [...r.externals].sort() };
  });
  endPhase('resolve');

  // ---- graph
  phase('graph');
  const projectGraph = await buildDependencyGraph(fileContexts, depMap);
  const warnings = projectGraph.circularDependencyWarnings ?? [];
  const fanIn = fileImportFanIn(projectGraph);
  fileContexts = fileContexts.map((fc) =>
    fc.diagnostics?.includes('parse:error')
      ? fc
      : { ...fc, summary: buildFileSummaryFromContext(fc, fanIn.get(fc.filePath) ?? 0) }
  );
  endPhase('graph');

  const readContent = (rel: string) => fs.readFileSync(path.join(targetDir, rel), 'utf-8');
  const baseStats: SummarizeStats = {
    provider,
    model,
    llm: 0,
    cached: 0,
    trivial: 0,
    failed: 0,
    skipped: 0,
    usage: { requests: 0, inputTokens: 0, outputTokens: 0, thinkingTokens: 0 },
    modelsUsed: {},
  };
  let summaries: GenerateResult['summaries'] = { ...baseStats, mode: 'skipped', skipped: fileContexts.length };

  const result = (): GenerateResult => ({
    targetDir,
    contextDir: path.join(targetDir, '.ai-context'),
    files: fileContexts.length,
    languages: countBy(fileContexts, (f) => f.language),
    parseReused: parsed.reused,
    sourceBytes: parsed.sourceBytes,
    skippedLarge: scan.skippedLarge.length,
    imports: { local: resolveStats.local, resolved: resolveStats.resolved },
    graph: {
      nodes: projectGraph.nodes.length,
      edges: projectGraph.edges.filter((e) => e.relation === 'imports').length,
      cycles: warnings,
    },
    summaries,
    timings,
    totalMs: performance.now() - t0,
  });

  // ---- dry run: plan only, nothing written, no API calls
  if (opts.dryRun) {
    const plan = planSummaries(fileContexts, readContent, config, targetDir);
    const cloud = provider !== 'ollama';
    const est = estimateCostFromChars(plan.inputChars, plan.todo, model);
    return {
      ...result(),
      dryRun: {
        plan,
        provider,
        model,
        cost: cloud ? { provider, model, files: plan.todo, requests: plan.requests, ...est } : undefined,
      },
    };
  }

  // ---- LLM availability
  let useLlm = opts.skipLlm !== true;
  let ollamaSchema = false;
  if (useLlm && provider === 'ollama') {
    const base = config.llm?.ollamaUrl ?? 'http://localhost:11434';
    const probe = await probeOllama(base, model);
    if (!probe.reachable) {
      notice(
        'warn',
        `Ollama isn't running at ${base} — using parser summaries. Start it with \`ollama serve\` (or \`brew services start ollama\`), or pass --skip-llm to silence this.`
      );
      useLlm = false;
      summaries = { ...summaries, mode: 'unavailable', aborted: 'Ollama not reachable' };
    } else if (!probe.hasModel) {
      notice(
        'warn',
        `Ollama model "${model}" isn't pulled — using parser summaries. Run \`ollama pull ${model}\`${
          probe.models.length ? ` or set llm.model to one of: ${probe.models.slice(0, 5).join(', ')}` : ''
        }.`
      );
      useLlm = false;
      summaries = { ...summaries, mode: 'unavailable', aborted: `model ${model} not installed` };
    }
    ollamaSchema = probe.supportsSchema;
  } else if (useLlm) {
    const key = resolveApiKey(provider, opts);
    if (!key) {
      notice(
        'warn',
        `${apiKeyEnvVar(provider)} is not set — using parser summaries. Export it in your shell (never commit it).`
      );
      useLlm = false;
      summaries = { ...summaries, mode: 'unavailable', aborted: 'API key missing' };
    } else if (!opts.yes && opts.confirmCost) {
      const plan = planSummaries(fileContexts, readContent, config, targetDir);
      if (plan.todo > 0) {
        const est = estimateCostFromChars(plan.inputChars, plan.todo, model);
        const ok = await opts.confirmCost({ provider, model, files: plan.todo, requests: plan.requests, ...est });
        if (!ok) {
          useLlm = false;
          summaries = { ...summaries, mode: 'declined' };
        }
      }
    }
  }

  // ---- LLM summaries
  phaseStart = performance.now();
  if (useLlm) {
    phase('llm', { done: 0, total: fileContexts.length });
    const out = await summarizeFiles(fileContexts, readContent, {
      config,
      projectRoot: targetDir,
      anthropicApiKey: opts.anthropicApiKey,
      openaiApiKey: opts.openaiApiKey,
      geminiApiKey: opts.geminiApiKey,
      debugLlm: opts.debugLlm,
      ollamaSchemaFormat: ollamaSchema,
      pruneCache: !limited,
      onFailover: (from, to, reason) =>
        notice(
          'info',
          `${from} is busy (${reason.replace(/^Gemini HTTP (\d+):.*/, 'HTTP $1')}) — also using ${to} while it cools down.`
        ),
      onProgress: (done, total, file, fromCache) => phase('llm', { done, total, file, fromCache }),
    });
    fileContexts = out.contexts;
    summaries = { ...out.stats, mode: 'llm' };
    if (out.stats.aborted) {
      notice(
        'warn',
        `Stopped calling ${provider} after repeated errors (${out.stats.aborted}). Remaining files keep parser summaries.`
      );
    }
  } else {
    const tag = opts.skipLlm ? 'llm:skipped' : 'llm:unavailable';
    fileContexts = fileContexts.map((fc: FileContext) => mergeDiagnostics(fc, tag));
  }
  endPhase('llm');

  // ---- write
  phase('write');
  const manifestExtra: Record<string, { mtimeMs: number; size: number }> = {};
  for (const f of files) manifestExtra[f.relPath] = { mtimeMs: f.mtimeMs, size: f.size };
  const stats: IndexStats = {
    sourceBytes: parsed.sourceBytes,
    localImports: resolveStats.local,
    resolvedImports: resolveStats.resolved,
    summaries: {
      llm: summaries.llm,
      cached: summaries.cached,
      heuristic: fileContexts.length - summaries.llm - summaries.cached,
      failed: summaries.failed,
      provider: summaries.mode === 'llm' ? provider : undefined,
      model: summaries.mode === 'llm' ? model : undefined,
    },
  };
  const write = await writeContext(fileContexts, projectGraph, targetDir, warnings, stats, manifestExtra);
  endPhase('write');

  return { ...result(), write };
}
