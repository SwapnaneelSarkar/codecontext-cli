import { FileContext, ProjectGraph, type IndexStats } from '@codecontext/core';
export interface WriteResult {
    contextDir: string;
    indexBytes: number;
    contextMdBytes: number;
    claudeMdBytes: number;
    filesWritten: number;
    staleRemoved: number;
}
/**
 * Write generated context to .ai-context/ folder
 */
export declare function writeContext(fileContexts: FileContext[], projectGraph: ProjectGraph, baseDir: string, warnings?: string[], stats?: IndexStats, manifestExtra?: Record<string, {
    mtimeMs?: number;
    size?: number;
}>): Promise<WriteResult>;
//# sourceMappingURL=contextWriter.d.ts.map