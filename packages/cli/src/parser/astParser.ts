import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  FileContext,
  getLanguageFromExtension,
  getFileExtension,
  type ImportRecord,
} from '@codecontext/core';
import { sha256Hex } from '../utils/hash';
import { detectApiUsage, detectDbAccess } from './heuristics';
import {
  extractDart,
  extractGo,
  extractJsTsLike,
  extractPython,
  type Extracted,
} from './regexExtract';
import { extractTsJsTree } from './treeSitterExtract';
import { leadingDocComment, stripComments, type CommentStyle } from './sourceText';
import { describePurpose, detectRole } from './fileRole';
import type { ScannedFile } from './fileScanner';

/** Bump when extraction output changes so cached parses are discarded. */
export const PARSER_VERSION = '2';

const JS_EXTS = new Set(['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs']);

function commentStyle(ext: string): CommentStyle {
  if (ext === 'py') return 'python';
  if (ext === 'go') return 'go';
  if (ext === 'dart') return 'dart';
  return 'js';
}

function extract(content: string, ext: string): { extracted: Extracted; via: string } {
  if (JS_EXTS.has(ext)) {
    const ts = extractTsJsTree(content, ext);
    if (ts) return { extracted: ts, via: 'tree-sitter' };
    return { extracted: extractJsTsLike(content), via: 'regex' };
  }
  if (ext === 'py') return { extracted: extractPython(content), via: 'lexer' };
  if (ext === 'go') return { extracted: extractGo(content), via: 'lexer' };
  if (ext === 'dart') return { extracted: extractDart(content), via: 'lexer' };
  return { extracted: extractJsTsLike(content), via: 'regex' };
}

/** Parse one file's content into a FileContext (summary is filled in later). */
export function parseFileContent(relPath: string, content: string, contentHash?: string): FileContext {
  const ext = getFileExtension(relPath).toLowerCase();
  const language = getLanguageFromExtension(ext);
  const { extracted, via } = extract(content, ext);
  const style = commentStyle(ext);
  const text = extracted.strippedText ?? stripComments(content, style);

  const dbAccess = detectDbAccess(text, language, extracted.imports);
  const apiUsage = detectApiUsage(text, language, extracted.imports, relPath);

  const roleInput = {
    filePath: relPath,
    language,
    exports: extracted.exports,
    functions: extracted.functions,
    imports: extracted.imports,
    apiUsage,
    hints: extracted.hints,
  };
  const role = detectRole(roleInput);
  const purpose = leadingDocComment(content, style) || describePurpose(role, roleInput);

  const diagnostics = [`parser:${via}`];
  if (extracted.hints.includes('syntax-error')) diagnostics.push('parse:syntax-error');

  const importRecords: ImportRecord[] = extracted.importDetails.map((d) => ({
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
    contentHash: contentHash ?? sha256Hex(content),
  };
}

interface ParseCacheEntry {
  mtimeMs: number;
  size: number;
  hash: string;
  ctx: FileContext;
}

interface ParseCacheFile {
  version: string;
  entries: Record<string, ParseCacheEntry>;
}

function parseCachePath(projectRoot: string): string {
  return path.join(projectRoot, '.ai-context', 'cache', 'parse.json');
}

function loadParseCache(projectRoot: string): ParseCacheFile {
  try {
    const raw = JSON.parse(fs.readFileSync(parseCachePath(projectRoot), 'utf-8')) as ParseCacheFile;
    if (raw.version === PARSER_VERSION && raw.entries) return raw;
  } catch {
    /* missing or corrupt */
  }
  return { version: PARSER_VERSION, entries: {} };
}

export function clearParseCache(projectRoot: string): void {
  try {
    fs.unlinkSync(parseCachePath(projectRoot));
  } catch {
    /* ignore */
  }
}

export interface ParseResult {
  contexts: FileContext[];
  /** Files whose parse came from the cache */
  reused: number;
  sourceBytes: number;
}

function clone(ctx: FileContext): FileContext {
  return {
    ...ctx,
    importRecords: ctx.importRecords?.map((r) => ({ ...r, resolvedPath: null })),
  };
}

export function failedContext(relPath: string, error: unknown): FileContext {
  return {
    filePath: relPath,
    language: getLanguageFromExtension(getFileExtension(relPath)),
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

interface PendingParse {
  index: number;
  relPath: string;
  content: string;
  hash: string;
}

/** Below this many files, worker startup (~40 ms each) costs more than it saves. */
const PARALLEL_MIN_FILES = 150;
const CHUNK = 24;

/**
 * Parse on worker threads when there's enough work; falls back to the main
 * thread if workers are unavailable (e.g. running from TS sources in tests).
 */
async function parseMany(
  items: PendingParse[],
  onParsed: (count: number, lastFile: string) => void
): Promise<FileContext[]> {
  const workerFile = path.join(__dirname, 'parseWorker.js');
  const cores = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
  const workers = Math.min(Math.max(1, cores - 1), 8, Math.ceil(items.length / (CHUNK * 3)));
  const out: FileContext[] = new Array(items.length);

  const parseHere = (from: number) => {
    for (let k = from; k < items.length; k++) {
      if (out[k]) continue;
      try {
        out[k] = parseFileContent(items[k].relPath, items[k].content, items[k].hash);
      } catch (e) {
        out[k] = failedContext(items[k].relPath, e);
      }
      onParsed(1, items[k].relPath);
    }
  };

  if (items.length < PARALLEL_MIN_FILES || workers < 2 || !fs.existsSync(workerFile)) {
    parseHere(0);
    return out;
  }

  const { Worker } = await import('worker_threads');
  let next = 0;
  /** Set once a worker fails: late replies from the others are ignored. */
  let failed = false;
  const pool: InstanceType<typeof Worker>[] = [];
  try {
    await new Promise<void>((resolve, reject) => {
      let active = 0;
      const feed = (w: InstanceType<typeof Worker>) => {
        if (next >= items.length) {
          if (--active === 0) resolve();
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
        w.on('message', (msg: { id: number; out: FileContext[] }) => {
          if (failed) return;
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
  } catch {
    // Native addon or worker failure — finish whatever is left on this thread.
    parseHere(0);
  } finally {
    await Promise.all(pool.map((w) => w.terminate()));
  }
  return out;
}

/**
 * Parse scanned files, reusing cached results for files whose mtime+size or
 * content hash is unchanged since the last run. Remaining files are parsed in
 * parallel on worker threads when there are enough of them.
 */
export async function parseProjectFiles(
  files: ScannedFile[],
  projectRoot: string,
  opts: {
    useCache?: boolean;
    /** Persist `.ai-context/cache/parse.json` (off for dry runs). */
    writeCache?: boolean;
    /** Partial run (`--max-files`): keep cache entries for files outside this run. */
    keepOtherEntries?: boolean;
    onProgress?: (done: number, total: number, file: string) => void;
  } = {}
): Promise<ParseResult> {
  const useCache = opts.useCache !== false;
  const cache = useCache ? loadParseCache(projectRoot) : { version: PARSER_VERSION, entries: {} };
  const next: ParseCacheFile = { version: PARSER_VERSION, entries: {} };
  const contexts: FileContext[] = new Array(files.length);
  const pending: PendingParse[] = [];
  let reused = 0;
  let sourceBytes = 0;
  let done = 0;
  let lastTick = 0;
  const tick = (n: number, file: string) => {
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
      const hash = sha256Hex(content);
      if (prev && prev.hash === hash) {
        contexts[i] = clone(prev.ctx);
        next.entries[f.relPath] = { ...prev, mtimeMs: f.mtimeMs, size: f.size };
        reused++;
        tick(1, f.relPath);
      } else {
        pending.push({ index: i, relPath: f.relPath, content, hash });
      }
    } catch (error) {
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
      fs.writeFileSync(parseCachePath(projectRoot), JSON.stringify({ version: PARSER_VERSION, entries }));
    } catch {
      /* cache is best-effort */
    }
  }

  return { contexts, reused, sourceBytes };
}

/**
 * Parse absolute file paths without caching (kept for programmatic callers).
 */
export async function parseFilesAST(files: string[], baseDir: string): Promise<FileContext[]> {
  return files.map((absPath) => {
    const rel = path.relative(baseDir, absPath).split(path.sep).join('/');
    try {
      return parseFileContent(rel, fs.readFileSync(absPath, 'utf-8'));
    } catch (error) {
      return failedContext(rel, error);
    }
  });
}
