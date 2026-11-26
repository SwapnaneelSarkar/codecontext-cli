"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.runGenerate = runGenerate;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const fileScanner_1 = require("../parser/fileScanner");
const astParser_1 = require("../parser/astParser");
const dependencyMapper_1 = require("../parser/dependencyMapper");
const graphBuilder_1 = require("../graph/graphBuilder");
const contextWriter_1 = require("../writer/contextWriter");
const contextMarkdown_1 = require("../writer/contextMarkdown");
const loadConfig_1 = require("../config/loadConfig");
const llmSummarizer_1 = require("../summarizer/llmSummarizer");
function countBy(items, key) {
    const m = new Map();
    for (const i of items)
        m.set(key(i), (m.get(key(i)) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
}
async function runGenerate(opts) {
    const t0 = performance.now();
    const timings = {};
    let phaseStart = t0;
    const phase = (p, detail) => {
        opts.onProgress?.(p, detail);
    };
    const endPhase = (p) => {
        const now = performance.now();
        timings[p] = now - phaseStart;
        phaseStart = now;
    };
    const notice = (level, msg) => opts.onNotice?.(level, msg);
    const targetDir = path.resolve(opts.targetDir);
    if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
        throw new Error(`Not a directory: ${targetDir}`);
    }
    const config = (0, loadConfig_1.loadProjectConfig)(targetDir, (m) => notice('warn', m), (m) => !opts.skipLlm && notice('info', m));
    if (opts.concurrency && config.llm)
        config.llm.maxConcurrency = opts.concurrency;
    const provider = (0, llmSummarizer_1.resolveProvider)(config.llm);
    const model = (0, llmSummarizer_1.resolveModel)(config.llm);
    if (opts.clearCache && !opts.dryRun) {
        (0, llmSummarizer_1.clearSummaryCache)(targetDir);
        (0, astParser_1.clearParseCache)(targetDir);
    }
    // ---- scan
    phase('scan');
    const scan = await (0, fileScanner_1.scanProject)(targetDir, {
        followSymlinks: config.scan?.followSymlinks,
        maxFileSizeKb: config.scan?.maxFileSizeKb,
        exclude: config.exclude,
        include: config.include,
    });
    let files = scan.files;
    const limited = !!opts.maxFiles && opts.maxFiles > 0 && files.length > opts.maxFiles;
    if (limited)
        files = files.slice(0, opts.maxFiles);
    if (scan.skippedLarge.length) {
        notice('info', `Skipped ${scan.skippedLarge.length} file(s) over ${config.scan?.maxFileSizeKb ?? 1024} KB (likely generated): ${scan.skippedLarge
            .slice(0, 3)
            .join(', ')}${scan.skippedLarge.length > 3 ? ', …' : ''}`);
    }
    if (files.length === 0) {
        notice('warn', `No source files found in ${targetDir} (TS/JS, Python, Go, Dart).`);
    }
    endPhase('scan');
    // ---- parse
    phase('parse', { done: 0, total: files.length });
    const parsed = await (0, astParser_1.parseProjectFiles)(files, targetDir, {
        useCache: !opts.clearCache,
        writeCache: !opts.dryRun,
        keepOtherEntries: limited,
        onProgress: (done, total, file) => phase('parse', { done, total, file }),
    });
    let fileContexts = parsed.contexts;
    endPhase('parse');
    // ---- resolve imports
    phase('resolve');
    const { map: depMap, stats: resolveStats } = (0, dependencyMapper_1.mapDependencies)(fileContexts, targetDir, scan.manifests);
    fileContexts = fileContexts.map((fc) => {
        const r = depMap.get(fc.filePath);
        if (!r)
            return fc;
        return { ...fc, importRecords: r.importRecords, dependencies: [...r.externals].sort() };
    });
    endPhase('resolve');
    // ---- graph
    phase('graph');
    const projectGraph = await (0, graphBuilder_1.buildDependencyGraph)(fileContexts, depMap);
    const warnings = projectGraph.circularDependencyWarnings ?? [];
    const fanIn = (0, contextMarkdown_1.fileImportFanIn)(projectGraph);
    fileContexts = fileContexts.map((fc) => fc.diagnostics?.includes('parse:error')
        ? fc
        : { ...fc, summary: (0, contextMarkdown_1.buildFileSummaryFromContext)(fc, fanIn.get(fc.filePath) ?? 0) });
    endPhase('graph');
    const readContent = (rel) => fs.readFileSync(path.join(targetDir, rel), 'utf-8');
    const baseStats = {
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
    let summaries = { ...baseStats, mode: 'skipped', skipped: fileContexts.length };
    const result = () => ({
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
        const plan = (0, llmSummarizer_1.planSummaries)(fileContexts, readContent, config, targetDir);
        const cloud = provider !== 'ollama';
        const est = (0, llmSummarizer_1.estimateCostFromChars)(plan.inputChars, plan.todo, model);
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
        const probe = await (0, llmSummarizer_1.probeOllama)(base, model);
        if (!probe.reachable) {
            notice('warn', `Ollama isn't running at ${base} — using parser summaries. Start it with \`ollama serve\` (or \`brew services start ollama\`), or pass --skip-llm to silence this.`);
            useLlm = false;
            summaries = { ...summaries, mode: 'unavailable', aborted: 'Ollama not reachable' };
        }
        else if (!probe.hasModel) {
            notice('warn', `Ollama model "${model}" isn't pulled — using parser summaries. Run \`ollama pull ${model}\`${probe.models.length ? ` or set llm.model to one of: ${probe.models.slice(0, 5).join(', ')}` : ''}.`);
            useLlm = false;
            summaries = { ...summaries, mode: 'unavailable', aborted: `model ${model} not installed` };
        }
        ollamaSchema = probe.supportsSchema;
    }
    else if (useLlm) {
        const key = (0, llmSummarizer_1.resolveApiKey)(provider, opts);
        if (!key) {
            notice('warn', `${(0, llmSummarizer_1.apiKeyEnvVar)(provider)} is not set — using parser summaries. Export it in your shell (never commit it).`);
            useLlm = false;
            summaries = { ...summaries, mode: 'unavailable', aborted: 'API key missing' };
        }
        else if (!opts.yes && opts.confirmCost) {
            const plan = (0, llmSummarizer_1.planSummaries)(fileContexts, readContent, config, targetDir);
            if (plan.todo > 0) {
                const est = (0, llmSummarizer_1.estimateCostFromChars)(plan.inputChars, plan.todo, model);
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
        const out = await (0, llmSummarizer_1.summarizeFiles)(fileContexts, readContent, {
            config,
            projectRoot: targetDir,
            anthropicApiKey: opts.anthropicApiKey,
            openaiApiKey: opts.openaiApiKey,
            geminiApiKey: opts.geminiApiKey,
            debugLlm: opts.debugLlm,
            ollamaSchemaFormat: ollamaSchema,
            pruneCache: !limited,
            onFailover: (from, to, reason) => notice('info', `${from} is busy (${reason.replace(/^Gemini HTTP (\d+):.*/, 'HTTP $1')}) — also using ${to} while it cools down.`),
            onProgress: (done, total, file, fromCache) => phase('llm', { done, total, file, fromCache }),
        });
        fileContexts = out.contexts;
        summaries = { ...out.stats, mode: 'llm' };
        if (out.stats.aborted) {
            notice('warn', `Stopped calling ${provider} after repeated errors (${out.stats.aborted}). Remaining files keep parser summaries.`);
        }
    }
    else {
        const tag = opts.skipLlm ? 'llm:skipped' : 'llm:unavailable';
        fileContexts = fileContexts.map((fc) => (0, llmSummarizer_1.mergeDiagnostics)(fc, tag));
    }
    endPhase('llm');
    // ---- write
    phase('write');
    const manifestExtra = {};
    for (const f of files)
        manifestExtra[f.relPath] = { mtimeMs: f.mtimeMs, size: f.size };
    const stats = {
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
    const write = await (0, contextWriter_1.writeContext)(fileContexts, projectGraph, targetDir, warnings, stats, manifestExtra);
    endPhase('write');
    return { ...result(), write };
}
//# sourceMappingURL=runGenerate.js.map