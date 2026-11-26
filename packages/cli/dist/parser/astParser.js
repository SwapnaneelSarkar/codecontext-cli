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
exports.PARSER_VERSION = void 0;
exports.parseFileContent = parseFileContent;
exports.clearParseCache = clearParseCache;
exports.failedContext = failedContext;
exports.parseProjectFiles = parseProjectFiles;
exports.parseFilesAST = parseFilesAST;
const fs = __importStar(require("fs"));
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const core_1 = require("@codecontext/core");
const hash_1 = require("../utils/hash");
const heuristics_1 = require("./heuristics");
const regexExtract_1 = require("./regexExtract");
const treeSitterExtract_1 = require("./treeSitterExtract");
const sourceText_1 = require("./sourceText");
const fileRole_1 = require("./fileRole");
/** Bump when extraction output changes so cached parses are discarded. */
exports.PARSER_VERSION = '2';
const JS_EXTS = new Set(['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs']);
function commentStyle(ext) {
    if (ext === 'py')
        return 'python';
    if (ext === 'go')
        return 'go';
    if (ext === 'dart')
        return 'dart';
    return 'js';
}
function extract(content, ext) {
    if (JS_EXTS.has(ext)) {
        const ts = (0, treeSitterExtract_1.extractTsJsTree)(content, ext);
        if (ts)
            return { extracted: ts, via: 'tree-sitter' };
        return { extracted: (0, regexExtract_1.extractJsTsLike)(content), via: 'regex' };
    }
    if (ext === 'py')
        return { extracted: (0, regexExtract_1.extractPython)(content), via: 'lexer' };
    if (ext === 'go')
        return { extracted: (0, regexExtract_1.extractGo)(content), via: 'lexer' };
    if (ext === 'dart')
        return { extracted: (0, regexExtract_1.extractDart)(content), via: 'lexer' };
    return { extracted: (0, regexExtract_1.extractJsTsLike)(content), via: 'regex' };
}
/** Parse one file's content into a FileContext (summary is filled in later). */
function parseFileContent(relPath, content, contentHash) {
    const ext = (0, core_1.getFileExtension)(relPath).toLowerCase();
    const language = (0, core_1.getLanguageFromExtension)(ext);
    const { extracted, via } = extract(content, ext);
    const style = commentStyle(ext);
    const text = extracted.strippedText ?? (0, sourceText_1.stripComments)(content, style);
    const dbAccess = (0, heuristics_1.detectDbAccess)(text, language, extracted.imports);
    const apiUsage = (0, heuristics_1.detectApiUsage)(text, language, extracted.imports, relPath);
    const roleInput = {
        filePath: relPath,
        language,
        exports: extracted.exports,
        functions: extracted.functions,
        imports: extracted.imports,
        apiUsage,
        hints: extracted.hints,
    };
    const role = (0, fileRole_1.detectRole)(roleInput);
    const purpose = (0, sourceText_1.leadingDocComment)(content, style) || (0, fileRole_1.describePurpose)(role, roleInput);
    const diagnostics = [`parser:${via}`];
    if (extracted.hints.includes('syntax-error'))
        diagnostics.push('parse:syntax-error');
    const importRecords = extracted.importDetails.map((d) => ({
        specifier: d.specifier,
        resolvedPath: null,
        isDynamic: d.isDynamic,
        ...(d.isTypeOnly ? { isTypeOnly: true } : {}),
        ...(d.names ? { names: d.names } : {}),
    }));
    return {
        filePath: relPath,
        language,
        purpose,
        exports: extracted.exports,
        imports: extracted.imports,
        functions: extracted.functions,
        dependencies: extracted.dependencies,
        dbAccess,
        apiUsage,
        summary: '',
        diagnostics,
        importRecords,
        tags: [`role:${role}`],
        contentHash: contentHash ?? (0, hash_1.sha256Hex)(content),
    };
}
function parseCachePath(projectRoot) {
    return path.join(projectRoot, '.ai-context', 'cache', 'parse.json');
}
function loadParseCache(projectRoot) {
    try {
        const raw = JSON.parse(fs.readFileSync(parseCachePath(projectRoot), 'utf-8'));
        if (raw.version === exports.PARSER_VERSION && raw.entries)
            return raw;
    }
    catch {
        /* missing or corrupt */
    }
    return { version: exports.PARSER_VERSION, entries: {} };
}
function clearParseCache(projectRoot) {
    try {
        fs.unlinkSync(parseCachePath(projectRoot));
    }
    catch {
        /* ignore */
    }
}
function clone(ctx) {
    return {
        ...ctx,
        importRecords: ctx.importRecords?.map((r) => ({ ...r, resolvedPath: null })),
    };
}
function failedContext(relPath, error) {
    return {
        filePath: relPath,
        language: (0, core_1.getLanguageFromExtension)((0, core_1.getFileExtension)(relPath)),
        purpose: 'Failed to read file',
        exports: [],
        imports: [],
        functions: [],
        dependencies: [],
        dbAccess: [],
        apiUsage: [],
        summary: error instanceof Error ? error.message : String(error),
        diagnostics: ['parse:error'],
    };
}
/** Below this many files, worker startup (~40 ms each) costs more than it saves. */
const PARALLEL_MIN_FILES = 150;
const CHUNK = 24;
/**
 * Parse on worker threads when there's enough work; falls back to the main
 * thread if workers are unavailable (e.g. running from TS sources in tests).
 */
async function parseMany(items, onParsed) {
    const workerFile = path.join(__dirname, 'parseWorker.js');
    const cores = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
    const workers = Math.min(Math.max(1, cores - 1), 8, Math.ceil(items.length / (CHUNK * 3)));
    const out = new Array(items.length);
    const parseHere = (from) => {
        for (let k = from; k < items.length; k++) {
            if (out[k])
                continue;
            try {
                out[k] = parseFileContent(items[k].relPath, items[k].content, items[k].hash);
            }
            catch (e) {
                out[k] = failedContext(items[k].relPath, e);
            }
            onParsed(1, items[k].relPath);
        }
    };
    if (items.length < PARALLEL_MIN_FILES || workers < 2 || !fs.existsSync(workerFile)) {
        parseHere(0);
        return out;
    }
    const { Worker } = await Promise.resolve().then(() => __importStar(require('worker_threads')));
    let next = 0;
    /** Set once a worker fails: late replies from the others are ignored. */
    let failed = false;
    const pool = [];
    try {
        await new Promise((resolve, reject) => {
            let active = 0;
            const feed = (w) => {
                if (next >= items.length) {
                    if (--active === 0)
                        resolve();
                    return;
                }
                const start = next;
                const chunk = items.slice(start, start + CHUNK);
                next += chunk.length;
                w.postMessage({
                    id: start,
                    items: chunk.map((c) => ({ relPath: c.relPath, content: c.content, hash: c.hash })),
                });
            };
            for (let k = 0; k < workers; k++) {
                const w = new Worker(workerFile);
                pool.push(w);
                active++;
                w.on('message', (msg) => {
                    if (failed)
                        return;
                    msg.out.forEach((ctx, j) => {
                        out[msg.id + j] = ctx;
                    });
                    onParsed(msg.out.length, msg.out[msg.out.length - 1]?.filePath ?? '');
                    feed(w);
                });
                w.on('error', (e) => {
                    failed = true;
                    reject(e);
                });
                feed(w);
            }
        });
    }
    catch {
        // Native addon or worker failure — finish whatever is left on this thread.
        parseHere(0);
    }
    finally {
        await Promise.all(pool.map((w) => w.terminate()));
    }
    return out;
}
/**
 * Parse scanned files, reusing cached results for files whose mtime+size or
 * content hash is unchanged since the last run. Remaining files are parsed in
 * parallel on worker threads when there are enough of them.
 */
async function parseProjectFiles(files, projectRoot, opts = {}) {
    const useCache = opts.useCache !== false;
    const cache = useCache ? loadParseCache(projectRoot) : { version: exports.PARSER_VERSION, entries: {} };
    const next = { version: exports.PARSER_VERSION, entries: {} };
    const contexts = new Array(files.length);
    const pending = [];
    let reused = 0;
    let sourceBytes = 0;
    let done = 0;
    let lastTick = 0;
    const tick = (n, file) => {
        done += n;
        const now = Date.now();
        if (opts.onProgress && (now - lastTick > 50 || done === files.length)) {
            lastTick = now;
            opts.onProgress(done, files.length, file);
        }
    };
    for (let i = 0; i < files.length; i++) {
        const f = files[i];
        sourceBytes += f.size;
        const prev = cache.entries[f.relPath];
        if (prev && prev.mtimeMs === f.mtimeMs && prev.size === f.size) {
            contexts[i] = clone(prev.ctx);
            next.entries[f.relPath] = prev;
            reused++;
            tick(1, f.relPath);
            continue;
        }
        try {
            const content = fs.readFileSync(f.absPath, 'utf-8');
            const hash = (0, hash_1.sha256Hex)(content);
            if (prev && prev.hash === hash) {
                contexts[i] = clone(prev.ctx);
                next.entries[f.relPath] = { ...prev, mtimeMs: f.mtimeMs, size: f.size };
                reused++;
                tick(1, f.relPath);
            }
            else {
                pending.push({ index: i, relPath: f.relPath, content, hash });
            }
        }
        catch (error) {
            contexts[i] = failedContext(f.relPath, error);
            tick(1, f.relPath);
        }
    }
    const parsed = await parseMany(pending, tick);
    pending.forEach((p, k) => {
        const f = files[p.index];
        contexts[p.index] = parsed[k];
        next.entries[f.relPath] = { mtimeMs: f.mtimeMs, size: f.size, hash: p.hash, ctx: parsed[k] };
    });
    if (opts.writeCache !== false) {
        try {
            fs.mkdirSync(path.dirname(parseCachePath(projectRoot)), { recursive: true });
            const entries = opts.keepOtherEntries ? { ...cache.entries, ...next.entries } : next.entries;
            fs.writeFileSync(parseCachePath(projectRoot), JSON.stringify({ version: exports.PARSER_VERSION, entries }));
        }
        catch {
            /* cache is best-effort */
        }
    }
    return { contexts, reused, sourceBytes };
}
/**
 * Parse absolute file paths without caching (kept for programmatic callers).
 */
async function parseFilesAST(files, baseDir) {
    return files.map((absPath) => {
        const rel = path.relative(baseDir, absPath).split(path.sep).join('/');
        try {
            return parseFileContent(rel, fs.readFileSync(absPath, 'utf-8'));
        }
        catch (error) {
            return failedContext(rel, error);
        }
    });
}
//# sourceMappingURL=astParser.js.map