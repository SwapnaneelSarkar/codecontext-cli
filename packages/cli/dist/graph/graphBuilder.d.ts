import { FileContext, ProjectGraph } from '@codecontext/core';
import type { DependencyMap } from '../parser/dependencyMapper';
/**
 * Runtime import cycles (type-only imports excluded), shortest path per cycle.
 */
export declare function detectCycles(adj: Map<string, string[]>): string[];
/**
 * Build dependency graph from file contexts and resolved import map.
 */
export declare function buildDependencyGraph(fileContexts: FileContext[], dependencyMap: DependencyMap): Promise<ProjectGraph>;
//# sourceMappingURL=graphBuilder.d.ts.map