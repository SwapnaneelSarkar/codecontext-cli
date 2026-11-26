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
exports.queryCommand = void 0;
exports.loadIndex = loadIndex;
const commander_1 = require("commander");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const core_1 = require("@codecontext/core");
const projectRoot_1 = require("../utils/projectRoot");
const ui_1 = require("../utils/ui");
function loadIndex(root) {
    const indexPath = path.join(root, '.ai-context', 'index.json');
    if (!fs.existsSync(indexPath)) {
        console.error(ui_1.c.red(`No index at ${indexPath}. Run \`codecontext generate\` first.`));
        process.exit(1);
    }
    try {
        return JSON.parse(fs.readFileSync(indexPath, 'utf-8'));
    }
    catch {
        console.error(ui_1.c.red(`Failed to read ${indexPath} — re-run \`codecontext generate\`.`));
        process.exit(1);
    }
}
exports.queryCommand = new commander_1.Command('query')
    .description('Search generated context (BM25 over paths, symbols, purposes and summaries)')
    .option('-d, --dir <path>', 'Project root (overrides second positional [path])')
    .option('-p, --path <path>', 'Project root (same as --dir)')
    .option('-n, --limit <n>', 'Number of results', (v) => parseInt(v, 10), 10)
    .option('--json', 'Print results as JSON (for scripts and agents)', false)
    .argument('<question>', 'Question or keywords about your codebase')
    .argument('[path]', 'Project directory (default: current directory)')
    .action((question, positionalPath, options) => {
    const root = (0, projectRoot_1.resolveProjectRoot)(positionalPath, (0, projectRoot_1.projectDirOption)(options));
    const index = loadIndex(root);
    const ranked = (0, core_1.rankFilesByQuery)(question, index.files, options.limit || 10);
    const byPath = new Map(index.files.map((f) => [f.filePath, f]));
    if (options.json) {
        console.log(JSON.stringify(ranked.map((r) => {
            const f = byPath.get(r.filePath);
            return {
                filePath: r.filePath,
                score: Number(r.score.toFixed(3)),
                purpose: f?.purpose,
                summary: f?.summary,
                exports: f?.exports.slice(0, 20),
            };
        }), null, 2));
        return;
    }
    if (ranked.length === 0) {
        console.log(ui_1.c.yellow(`No matches for "${question}".`));
        return;
    }
    console.log(ui_1.c.cyan(`\nTop ${ranked.length} for: "${question}"\n`));
    const top = ranked[0].score;
    for (const r of ranked) {
        const f = byPath.get(r.filePath);
        const rel = Math.round((r.score / top) * 100);
        console.log(`${ui_1.c.bold(r.filePath)} ${ui_1.c.gray(`${rel}%`)}`);
        if (f?.purpose)
            console.log(`  ${f.purpose}`);
        if (f?.summary && f.summary !== f.purpose)
            console.log(ui_1.c.gray(`  ${f.summary.slice(0, 220)}${f.summary.length > 220 ? '…' : ''}`));
        console.log('');
    }
});
//# sourceMappingURL=query.js.map