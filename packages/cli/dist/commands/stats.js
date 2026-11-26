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
exports.statsCommand = void 0;
const commander_1 = require("commander");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const projectRoot_1 = require("../utils/projectRoot");
const ui_1 = require("../utils/ui");
const query_1 = require("./query");
exports.statsCommand = new commander_1.Command('stats')
    .description('Show coverage and quality stats for generated .ai-context')
    .option('-d, --dir <path>', 'Project root (overrides positional [path])')
    .option('-p, --path <path>', 'Project root (same as --dir)')
    .option('--json', 'Print stats as JSON', false)
    .argument('[path]', 'Project directory')
    .action((positionalPath, options) => {
    const root = (0, projectRoot_1.resolveProjectRoot)(positionalPath, (0, projectRoot_1.projectDirOption)(options));
    const index = (0, query_1.loadIndex)(root);
    const ctxDir = path.join(root, '.ai-context');
    const langs = new Map();
    const roles = new Map();
    let llmFiles = 0;
    let syntaxErrors = 0;
    for (const f of index.files) {
        langs.set(f.language, (langs.get(f.language) ?? 0) + 1);
        const role = f.tags?.find((t) => t.startsWith('role:'))?.slice(5) ?? 'unknown';
        roles.set(role, (roles.get(role) ?? 0) + 1);
        // Any provider tag (llm:gemini, llm:ollama, …) or a cache hit — not skipped/trivial/error outcomes.
        if (f.diagnostics?.some((d) => /^llm:/.test(d) && !/^llm:(skipped|trivial|unavailable|error|parse-error)$/.test(d))) {
            llmFiles++;
        }
        if (f.diagnostics?.includes('parse:syntax-error'))
            syntaxErrors++;
    }
    const fanIn = new Map();
    const idToPath = new Map(index.graph.nodes.filter((n) => n.filePath).map((n) => [n.id, n.filePath]));
    for (const e of index.graph.edges) {
        if (e.relation !== 'imports')
            continue;
        const p = idToPath.get(e.target);
        if (p)
            fanIn.set(p, (fanIn.get(p) ?? 0) + 1);
    }
    const topFanIn = [...fanIn.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
    const size = (name) => {
        try {
            return fs.statSync(path.join(ctxDir, name)).size;
        }
        catch {
            return 0;
        }
    };
    const st = index.stats;
    const data = {
        projectName: index.projectName,
        generatedAt: index.generatedAt,
        schemaVersion: index.schemaVersion,
        cliVersion: index.cliVersion,
        files: index.totalFiles,
        languages: Object.fromEntries(langs),
        roles: Object.fromEntries([...roles.entries()].sort((a, b) => b[1] - a[1])),
        imports: st ? { local: st.localImports, resolved: st.resolvedImports } : undefined,
        importEdges: index.graph.edges.filter((e) => e.relation === 'imports').length,
        llmSummarized: llmFiles,
        syntaxErrors,
        topImported: topFanIn.map(([p, n]) => ({ filePath: p, importedBy: n })),
        warnings: index.warnings ?? [],
        sizes: {
            sourceBytes: st?.sourceBytes,
            indexJson: size('index.json'),
            contextMd: size('CONTEXT.md'),
            claudeMd: size('CLAUDE.md'),
        },
    };
    if (options.json) {
        console.log(JSON.stringify(data, null, 2));
        return;
    }
    const row = (k, v) => console.log(`  ${ui_1.c.gray(k.padEnd(12))} ${v}`);
    console.log(ui_1.c.cyan(ui_1.c.bold(`\n${index.projectName}`)));
    console.log(ui_1.c.gray(`  generated ${index.generatedAt} · schema ${index.schemaVersion} · cli ${index.cliVersion ?? '?'}\n`));
    row('Files', `${(0, ui_1.formatCount)(index.totalFiles)} (${[...langs.entries()].map(([l, n]) => `${l} ${n}`).join(' · ')})`);
    row('Roles', [...roles.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([r, n]) => `${r} ${n}`).join(' · '));
    if (st) {
        const pct = st.localImports ? ((100 * st.resolvedImports) / st.localImports).toFixed(1) : '—';
        row('Imports', `${(0, ui_1.formatCount)(st.resolvedImports)}/${(0, ui_1.formatCount)(st.localImports)} local resolved (${pct}%)`);
    }
    row('Graph', `${(0, ui_1.formatCount)(data.importEdges)} import edges · ${(0, ui_1.formatCount)(index.graph.nodes.length)} nodes`);
    row('Summaries', `${(0, ui_1.formatCount)(llmFiles)} LLM · ${(0, ui_1.formatCount)(index.totalFiles - llmFiles)} parser-only`);
    if (syntaxErrors)
        row('Syntax', ui_1.c.yellow(`${syntaxErrors} file(s) parsed with syntax errors`));
    if (st?.sourceBytes) {
        const ctx = data.sizes.contextMd + data.sizes.claudeMd;
        row('Context', `CLAUDE.md + CONTEXT.md ≈ ${(0, ui_1.formatTokens)(ctx)} tokens vs ≈ ${(0, ui_1.formatTokens)(st.sourceBytes)} raw · index.json ${(0, ui_1.formatBytes)(data.sizes.indexJson)}`);
    }
    if (topFanIn.length) {
        console.log(`\n  ${ui_1.c.gray('Most imported')}`);
        for (const [p, n] of topFanIn)
            console.log(`    ${String(n).padStart(4)}  ${p}`);
    }
    if (data.warnings.length) {
        console.log(`\n  ${ui_1.c.yellow(`Warnings (${data.warnings.length})`)}`);
        for (const w of data.warnings.slice(0, 20))
            console.log(`    ${ui_1.c.yellow('•')} ${w}`);
        if (data.warnings.length > 20)
            console.log(ui_1.c.gray(`    … ${data.warnings.length - 20} more (use --json)`));
    }
    console.log('');
});
//# sourceMappingURL=stats.js.map