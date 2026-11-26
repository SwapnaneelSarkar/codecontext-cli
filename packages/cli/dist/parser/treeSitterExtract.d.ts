/**
 * TS/JS AST extraction via Tree-sitter (native bindings, optional at runtime).
 * Returns null when the grammar can't be loaded so callers fall back to regex.
 * (Python, Go and Dart use the lexer-based extractors in regexExtract.ts, which
 * match Tree-sitter output on their test corpora at a fraction of the cost.)
 */
import type { Extracted } from './regexExtract';
export declare function treeSitterAvailable(): boolean;
export declare function extractTsJsTree(source: string, ext: string): Extracted | null;
//# sourceMappingURL=treeSitterExtract.d.ts.map