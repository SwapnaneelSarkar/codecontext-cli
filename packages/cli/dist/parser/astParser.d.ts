import { FileContext } from '@codecontext/core';
import type { ScannedFile } from './fileScanner';
/** Bump when extraction output changes so cached parses are discarded. */
export declare const PARSER_VERSION = "2";
/** Parse one file's content into a FileContext (summary is filled in later). */
export declare function parseFileContent(relPath: string, content: string, contentHash?: string): FileContext;
export declare function clearParseCache(projectRoot: string): void;
export interface ParseResult {
    contexts: FileContext[];
    /** Files whose parse came from the cache */
    reused: number;
    sourceBytes: number;
}
export declare function failedContext(relPath: string, error: unknown): FileContext;
/**
 * Parse scanned files, reusing cached results for files whose mtime+size or
 * content hash is unchanged since the last run. Remaining files are parsed in
 * parallel on worker threads when there are enough of them.
 */
export declare function parseProjectFiles(files: ScannedFile[], projectRoot: string, opts?: {
    useCache?: boolean;
    /** Persist `.ai-context/cache/parse.json` (off for dry runs). */
    writeCache?: boolean;
    /** Partial run (`--max-files`): keep cache entries for files outside this run. */
    keepOtherEntries?: boolean;
    onProgress?: (done: number, total: number, file: string) => void;
}): Promise<ParseResult>;
/**
 * Parse absolute file paths without caching (kept for programmatic callers).
 */
export declare function parseFilesAST(files: string[], baseDir: string): Promise<FileContext[]>;
//# sourceMappingURL=astParser.d.ts.map