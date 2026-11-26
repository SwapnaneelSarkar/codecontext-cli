import type { FileContext, ImportRecord } from '@codecontext/core';
export interface ResolvedForFile {
    /** Project files this file imports (runtime + type-only) */
    resolved: string[];
    /** Subset of `resolved` that exists at runtime (no `import type`) */
    runtime: string[];
    /** External packages / modules */
    externals: string[];
    importRecords: ImportRecord[];
}
export type DependencyMap = Map<string, ResolvedForFile>;
export interface ResolveStats {
    /** Imports that point inside the project */
    local: number;
    /** …of which resolved to a scanned file */
    resolved: number;
}
/**
 * Resolve every import to a project file where possible.
 * Returns per-file resolution plus project-wide accuracy stats.
 */
export declare function mapDependencies(fileContexts: FileContext[], projectRoot: string, manifests?: string[]): {
    map: DependencyMap;
    stats: ResolveStats;
};
//# sourceMappingURL=dependencyMapper.d.ts.map