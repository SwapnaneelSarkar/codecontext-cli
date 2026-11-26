import type { FileContext } from '../types/index';
/** Ranked search hit */
export interface ScoredFile {
    filePath: string;
    score: number;
    summary: string;
    snippet: string;
}
/**
 * Split text into search terms. Identifiers are split on camelCase, snake_case,
 * kebab-case, dots and slashes (`getUserById` → get, user, by, id), and the whole
 * identifier is kept too so exact symbol queries still rank first.
 */
export declare function tokenize(text: string): string[];
/**
 * BM25 ranking over file contexts (shared by CLI `query` and the dashboard).
 */
export declare function rankFilesByQuery(query: string, files: FileContext[], topK?: number): ScoredFile[];
//# sourceMappingURL=bm25.d.ts.map