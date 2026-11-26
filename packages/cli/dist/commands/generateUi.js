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
exports.printReport = printReport;
exports.runGenerateWithUi = runGenerateWithUi;
const path = __importStar(require("path"));
const readline = __importStar(require("readline"));
const runGenerate_1 = require("../pipeline/runGenerate");
const ui_1 = require("../utils/ui");
const PHASE_LABEL = {
    scan: 'Scanning files',
    parse: 'Parsing',
    resolve: 'Resolving imports',
    graph: 'Building graph',
    llm: 'Summarizing',
    write: 'Writing .ai-context',
};
function confirm(question) {
    if (!process.stdin.isTTY || !process.stderr.isTTY)
        return Promise.resolve(true);
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
    return new Promise((resolve) => {
        rl.question(question, (answer) => {
            rl.close();
            resolve(!/^n(o)?$/i.test(answer.trim()));
        });
    });
}
function pct(n, d) {
    return d > 0 ? `${((100 * n) / d).toFixed(1)}%` : '—';
}
/** Throughput-based ETA that ignores cache hits (they'd make it wildly optimistic). */
function makeEta() {
    const start = Date.now();
    let real = 0;
    return (done, total, fromCache) => {
        if (!fromCache)
            real++;
        const elapsed = Date.now() - start;
        if (real < 2 || elapsed < 1500)
            return '';
        const perFile = elapsed / real;
        const left = Math.max(0, total - done) * perFile;
        return ` · ETA ${(0, ui_1.formatMs)(left)}`;
    };
}
function printReport(r, label) {
    const out = [];
    const row = (k, v) => out.push(`  ${ui_1.c.gray(k.padEnd(10))} ${v}`);
    row('Files', `${(0, ui_1.formatCount)(r.files)} ${ui_1.c.gray(`(${r.languages.map(([l, n]) => `${l} ${(0, ui_1.formatCount)(n)}`).join(' · ')})`)}`);
    if (r.parseReused > 0) {
        row('Parse', `${(0, ui_1.formatCount)(r.files - r.parseReused)} parsed · ${(0, ui_1.formatCount)(r.parseReused)} unchanged (cached)`);
    }
    row('Imports', r.imports.local
        ? `${(0, ui_1.formatCount)(r.imports.resolved)}/${(0, ui_1.formatCount)(r.imports.local)} local imports resolved ${ui_1.c.gray(`(${pct(r.imports.resolved, r.imports.local)})`)}`
        : ui_1.c.gray('no local imports'));
    row('Graph', `${(0, ui_1.formatCount)(r.graph.edges)} import edges${r.graph.cycles.length ? ` · ${ui_1.c.yellow(`${r.graph.cycles.length} import cycle${r.graph.cycles.length === 1 ? '' : 's'}`)}` : ''}`);
    const s = r.summaries;
    if (s.mode === 'llm') {
        const parts = [
            s.llm ? `${(0, ui_1.formatCount)(s.llm)} new` : '',
            s.cached ? `${(0, ui_1.formatCount)(s.cached)} cached` : '',
            s.trivial ? `${(0, ui_1.formatCount)(s.trivial)} trivial (parser)` : '',
            s.failed ? ui_1.c.yellow(`${(0, ui_1.formatCount)(s.failed)} failed`) : '',
            s.skipped ? ui_1.c.yellow(`${(0, ui_1.formatCount)(s.skipped)} skipped`) : '',
        ].filter(Boolean);
        const used = Object.keys(s.modelsUsed);
        const via = used.length > 1 || (used.length === 1 && used[0] !== s.model)
            ? used.map((m) => `${m} ×${s.modelsUsed[m]}`).join(', ')
            : s.model;
        row('Summaries', `${parts.join(' · ')} ${ui_1.c.gray(`(${s.provider}/${via})`)}`);
        if (s.usage.requests > 0 && s.provider !== 'ollama') {
            const u = s.usage;
            const money = (v) => `$${v < 0.01 ? v.toFixed(4) : v.toFixed(2)}`;
            const cost = !s.costUsd
                ? ''
                : s.freeTier
                    ? ` · $0 billed ${ui_1.c.gray(`(free-tier key; ${money(s.costUsd.value)} at list price)`)}`
                    : ` · ${s.costUsd.estimated ? '≈ ' : ''}${money(s.costUsd.value)} ${ui_1.c.gray(s.costUsd.estimated ? '(generic rate)' : '(list price)')}`;
            row('Usage', `${(0, ui_1.formatCount)(u.requests)} requests · ${(0, ui_1.formatCount)(u.inputTokens)} in / ${(0, ui_1.formatCount)(u.outputTokens + u.thinkingTokens)} out tokens${cost}`);
        }
        if (s.failed && s.lastError)
            row('', ui_1.c.gray(`last error: ${s.lastError.slice(0, 120)}`));
    }
    else {
        const why = s.mode === 'skipped' ? '--skip-llm' : s.mode === 'declined' ? 'declined' : s.aborted ?? 'LLM unavailable';
        row('Summaries', `parser-only ${ui_1.c.gray(`(${why})`)}`);
    }
    if (r.write) {
        const ctxChars = r.write.contextMdBytes + r.write.claudeMdBytes;
        const ratio = ctxChars > 0 ? r.sourceBytes / ctxChars : 0;
        row('Context', `CLAUDE.md + CONTEXT.md ≈ ${(0, ui_1.formatTokens)(ctxChars)} tokens vs ≈ ${(0, ui_1.formatTokens)(r.sourceBytes)} raw source${ratio >= 1.5 ? ui_1.c.green(` (${ratio.toFixed(0)}× smaller)`) : ''} · index.json ${(0, ui_1.formatBytes)(r.write.indexBytes)}`);
        if (r.write.staleRemoved)
            row('', ui_1.c.gray(`removed ${r.write.staleRemoved} stale file entr${r.write.staleRemoved === 1 ? 'y' : 'ies'}`));
    }
    const t = r.timings;
    row('Time', ['scan', 'parse', 'resolve', 'graph', 'llm', 'write']
        .filter((p) => (t[p] ?? 0) >= 1)
        .map((p) => `${p} ${(0, ui_1.formatMs)(t[p])}`)
        .join(ui_1.c.gray(' · ')));
    process.stderr.write(`${ui_1.sym.ok} ${ui_1.c.bold(label)} in ${(0, ui_1.formatMs)(r.totalMs)}\n\n${out.join('\n')}\n\n`);
    if (r.graph.cycles.length) {
        process.stderr.write(`  ${ui_1.c.gray('cycles:')}  ${r.graph.cycles.slice(0, 3).map((x) => x.replace(/^Import cycle: /, '')).join('\n           ')}${r.graph.cycles.length > 3 ? ui_1.c.gray(`\n           … run \`codecontext stats\` for all`) : ''}\n\n`);
    }
    process.stderr.write(`  ${ui_1.sym.arrow} ${path.join(r.contextDir, 'CLAUDE.md')}\n  ${ui_1.sym.arrow} ${path.join(r.contextDir, 'CONTEXT.md')}\n\n`);
}
function printDryRun(r) {
    const d = r.dryRun;
    const lines = [
        `${ui_1.sym.info} ${ui_1.c.bold('Dry run')} — nothing written, no API calls (${(0, ui_1.formatMs)(r.totalMs)})`,
        '',
        `  ${ui_1.c.gray('Files'.padEnd(10))} ${(0, ui_1.formatCount)(r.files)} (${r.languages.map(([l, n]) => `${l} ${n}`).join(' · ')})`,
        `  ${ui_1.c.gray('Imports'.padEnd(10))} ${(0, ui_1.formatCount)(r.imports.resolved)}/${(0, ui_1.formatCount)(r.imports.local)} local imports resolved (${pct(r.imports.resolved, r.imports.local)})`,
        `  ${ui_1.c.gray('LLM'.padEnd(10))} ${d.provider}/${d.model}: ${(0, ui_1.formatCount)(d.plan.todo)} to summarize in ${(0, ui_1.formatCount)(d.plan.requests)} request(s) · ${(0, ui_1.formatCount)(d.plan.cached)} cached · ${(0, ui_1.formatCount)(d.plan.trivial)} trivial`,
        `  ${ui_1.c.gray('Input'.padEnd(10))} ≈ ${(0, ui_1.formatTokens)(d.plan.inputChars)} tokens`,
    ];
    if (d.cost) {
        lines.push(`  ${ui_1.c.gray('Est. cost'.padEnd(10))} $${d.cost.low.toFixed(2)} – $${d.cost.high.toFixed(2)} ${ui_1.c.gray(d.cost.knownPrice ? `(${d.model} list price)` : '(generic rate — model not in price table)')}`);
    }
    else {
        lines.push(`  ${ui_1.c.gray('Est. cost'.padEnd(10))} $0 (local Ollama)`);
    }
    process.stderr.write(`${lines.join('\n')}\n\n`);
}
async function runGenerateWithUi(opts, label) {
    let progress = (0, ui_1.createProgress)(`${label.start}…`);
    let eta = makeEta();
    let current = null;
    try {
        const result = await (0, runGenerate_1.runGenerate)({
            ...opts,
            onNotice: (level, msg) => (level === 'warn' ? progress.warn(msg) : progress.info(msg)),
            confirmCost: async (est) => {
                progress.stop();
                const ok = await confirm(`${ui_1.sym.info} Summarize ${(0, ui_1.formatCount)(est.files)} files with ${est.provider}/${est.model} in ${(0, ui_1.formatCount)(est.requests)} request(s) (≈ ${(0, ui_1.formatTokens)(est.approxTokens * 4)} input tokens, est. $${est.low.toFixed(2)}–$${est.high.toFixed(2)})? ${ui_1.c.gray('[Y/n] ')}`);
                progress = (0, ui_1.createProgress)(ok ? `${PHASE_LABEL.llm}…` : `${PHASE_LABEL.write}…`);
                return ok;
            },
            onProgress: (phase, d) => {
                if (phase !== current) {
                    current = phase;
                    if (phase === 'llm')
                        eta = makeEta();
                }
                const base = PHASE_LABEL[phase];
                if (d?.total && d.done !== undefined) {
                    const tail = phase === 'llm' ? eta(d.done, d.total, d.fromCache === true) : '';
                    const file = d.file ? ui_1.c.gray(` ${d.file}`) : '';
                    progress.update(`${base} ${(0, ui_1.bar)(d.done, d.total)} ${(0, ui_1.formatCount)(d.done)}/${(0, ui_1.formatCount)(d.total)}${tail}${file}`);
                }
                else {
                    progress.update(`${base}…`);
                }
            },
        });
        progress.stop();
        if (result.dryRun)
            printDryRun(result);
        else
            printReport(result, label.done);
    }
    catch (error) {
        progress.fail(ui_1.c.red(label.failed));
        process.stderr.write(`  ${ui_1.c.red(error instanceof Error ? error.message : String(error))}\n`);
        if (opts.debugLlm && error instanceof Error && error.stack)
            process.stderr.write(`${ui_1.c.gray(error.stack)}\n`);
        process.exit(1);
    }
}
//# sourceMappingURL=generateUi.js.map