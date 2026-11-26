/**
 * Schema version for .ai-context JSON files
 */
export declare const SCHEMA_VERSION = "1";
/**
 * Single import edge (static or dynamic)
 */
export interface ImportRecord {
    specifier: string;
    resolvedPath: string | null;
    isDynamic: boolean;
    /** `import type` / `export type … from` — erased at runtime, ignored for cycle detection */
    isTypeOnly?: boolean;
    /** Imported names for Python `from x import a, b` (used to resolve submodules) */
    names?: string[];
}
/**
 * File-level context information extracted during parsing
 */
export interface FileContext {
    filePath: string;
    /** e.g. TypeScript, Python, Go, Dart (first-class for Flutter projects) */
    language: string;
    purpose: string;
    exports: string[];
    imports: string[];
    functions: string[];
    dependencies: string[];
    dbAccess: string[];
    apiUsage: string[];
    summary: string;
    /** Parse or resolution warnings */
    diagnostics?: string[];
    /** Structured imports when available */
    importRecords?: ImportRecord[];
    /** LLM-enriched labels */
    tags?: string[];
    risks?: string[];
    entrypoints?: string[];
    relatedConcerns?: string[];
    /** sha256 of file content for incremental runs */
    contentHash?: string;
}
/**
 * Metadata attached to graph nodes
 */
export interface GraphNodeMetadata {
    /**
     * @deprecated No longer written (it duplicated `ProjectIndex.files`).
     * Look the file up by `GraphNode.filePath` instead.
     */
    file?: FileContext;
    language?: string;
    /** Module aggregation */
    moduleName?: string;
    childFileIds?: string[];
    dbHint?: string;
    apiMethod?: string;
    apiPath?: string;
}
/**
 * Graph node representing a file, module, database, or API
 */
export interface GraphNode {
    id: string;
    type: 'file' | 'module' | 'db' | 'api';
    label: string;
    /** Relative file path when type is file */
    filePath?: string;
    metadata: GraphNodeMetadata;
}
/**
 * Edge representing relationships between graph nodes
 */
export interface GraphEdge {
    source: string;
    target: string;
    relation: 'imports' | 'calls' | 'writes_to' | 'reads_from';
}
/**
 * Project dependency graph structure
 */
export interface ProjectGraph {
    version: string;
    generatedAt: string;
    nodes: GraphNode[];
    edges: GraphEdge[];
    circularDependencyWarnings?: string[];
}
/**
 * Complete project index with all context information
 */
export interface ProjectIndex {
    schemaVersion: string;
    cliVersion?: string;
    projectName: string;
    generatedAt: string;
    totalFiles: number;
    languages: string[];
    modules: string[];
    files: FileContext[];
    graph: ProjectGraph;
    warnings?: string[];
    /** Extractor version that produced `files` (bumps invalidate the parse cache) */
    parserVersion?: string;
    stats?: IndexStats;
}
/**
 * Quality / coverage numbers recorded at generate time
 */
export interface IndexStats {
    /** Total bytes of scanned source */
    sourceBytes: number;
    /** Imports that point inside the project (relative, alias, workspace, own module) */
    localImports: number;
    /** Local imports resolved to a scanned file */
    resolvedImports: number;
    summaries?: {
        llm: number;
        cached: number;
        heuristic: number;
        failed: number;
        provider?: string;
        model?: string;
    };
    timingsMs?: Record<string, number>;
}
/**
 * Per-file manifest entry for incremental updates
 */
export interface ManifestEntry {
    contentHash: string;
    summaryHash?: string;
    mtimeMs?: number;
    size?: number;
}
export type ContextManifest = Record<string, ManifestEntry>;
//# sourceMappingURL=index.d.ts.map