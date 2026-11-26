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
exports.writeContext = writeContext;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const core_1 = require("@codecontext/core");
const hash_1 = require("../utils/hash");
const cliVersion_1 = require("../utils/cliVersion");
const contextMarkdown_1 = require("./contextMarkdown");
const astParser_1 = require("../parser/astParser");
function buildCursorRulesFragment(projectName, files) {
    const topImports = new Map();
    for (const f of files) {
        for (const d of new Set(f.dependencies)) {
            topImports.set(d, (topImports.get(d) ?? 0) + 1);
        }
    }
    const sorted = [...topImports.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 12)
        .map(([k]) => k);
    return [
        `# CodeContext — ${projectName}`,
        '',
        'Before editing, read `.ai-context/CLAUDE.md` (orientation) and `.ai-context/CONTEXT.md` (key files, modules).',
        'Per-file detail lives in `.ai-context/files/*.json`; search with `codecontext query "<topic>"`.',
        '',
        'Frequent external dependencies:',
        ...sorted.map((s) => `- ${s}`),
        '',
    ].join('\n');
}
/** Write only when content changed (keeps mtimes stable for git / file watchers). */
function writeIfChanged(file, content) {
    try {
        if (fs.readFileSync(file, 'utf-8') === content)
            return false;
    }
    catch {
        /* missing */
    }
    fs.writeFileSync(file, content);
    return true;
}
/**
 * Write generated context to .ai-context/ folder
 */
async function writeContext(fileContexts, projectGraph, baseDir, warnings = [], stats, manifestExtra = {}) {
    const contextDir = path.join(baseDir, '.ai-context');
    const filesDir = path.join(contextDir, 'files');
    fs.mkdirSync(filesDir, { recursive: true });
    fs.mkdirSync(path.join(contextDir, 'cache'), { recursive: true });
    const manifest = {};
    const keep = new Set();
    let filesWritten = 0;
    for (const context of fileContexts) {
        const name = `${(0, hash_1.fileJsonSlug)(context.filePath)}.json`;
        keep.add(name);
        if (writeIfChanged(path.join(filesDir, name), JSON.stringify(context, null, 2)))
            filesWritten++;
        manifest[context.filePath] = {
            contentHash: context.contentHash ?? (0, hash_1.sha256Hex)(context.summary),
            summaryHash: (0, hash_1.sha256Hex)(`${context.purpose}\n${context.summary}`),
            ...manifestExtra[context.filePath],
        };
    }
    // Remove per-file JSON for files that were deleted or renamed since the last run.
    let staleRemoved = 0;
    for (const name of fs.readdirSync(filesDir)) {
        if (name.endsWith('.json') && !keep.has(name)) {
            fs.rmSync(path.join(filesDir, name), { force: true });
            staleRemoved++;
        }
    }
    writeIfChanged(path.join(contextDir, 'graph.json'), JSON.stringify(projectGraph, null, 2));
    const languages = Array.from(new Set(fileContexts.map((c) => c.language)));
    const modules = Array.from(new Set(fileContexts.flatMap((c) => c.dependencies))).sort();
    const projectIndex = {
        schemaVersion: core_1.SCHEMA_VERSION,
        cliVersion: (0, cliVersion_1.getCliVersion)(),
        parserVersion: astParser_1.PARSER_VERSION,
        projectName: path.basename(baseDir),
        generatedAt: projectGraph.generatedAt,
        totalFiles: fileContexts.length,
        languages,
        modules,
        files: fileContexts,
        graph: projectGraph,
        warnings,
        ...(stats ? { stats } : {}),
    };
    const indexJson = JSON.stringify(projectIndex, null, 2);
    fs.writeFileSync(path.join(contextDir, 'index.json'), indexJson);
    writeIfChanged(path.join(contextDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    const contextMd = (0, contextMarkdown_1.buildContextMd)(projectIndex.projectName, fileContexts, projectGraph);
    const claudeMd = (0, contextMarkdown_1.buildClaudeMemoryMd)(projectIndex.projectName, fileContexts, projectGraph);
    writeIfChanged(path.join(contextDir, 'CONTEXT.md'), contextMd);
    writeIfChanged(path.join(contextDir, '.cursorrules.fragment'), buildCursorRulesFragment(projectIndex.projectName, fileContexts));
    writeIfChanged(path.join(contextDir, 'CLAUDE.md'), claudeMd);
    return {
        contextDir,
        indexBytes: Buffer.byteLength(indexJson),
        contextMdBytes: Buffer.byteLength(contextMd),
        claudeMdBytes: Buffer.byteLength(claudeMd),
        filesWritten,
        staleRemoved,
    };
}
//# sourceMappingURL=contextWriter.js.map