import type { FileContext, ProjectGraph } from '@codecontext/core';
type SummaryFields = Pick<FileContext, 'language' | 'exports' | 'functions' | 'dependencies' | 'apiUsage'>;
/**
 * Heuristic summary from parsed FileContext (no LLM).
 * `usedBy` = number of project files importing this one.
 */
export declare function buildFileSummaryFromContext(fc: SummaryFields, usedBy?: number): string;
/** Number of project files that import each file (import edges only). */
export declare function fileImportFanIn(graph: ProjectGraph): Map<string, number>;
export declare function buildContextMd(projectName: string, files: FileContext[], graph: ProjectGraph): string;
export declare function buildClaudeMemoryMd(projectName: string, files: FileContext[], graph: ProjectGraph): string;
export {};
//# sourceMappingURL=contextMarkdown.d.ts.map