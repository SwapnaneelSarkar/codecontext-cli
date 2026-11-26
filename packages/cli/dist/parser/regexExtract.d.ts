export interface ImportDetail {
    specifier: string;
    isDynamic: boolean;
    isTypeOnly?: boolean;
    /** Python `from x import a, b` names */
    names?: string[];
}
export interface Extracted {
    imports: string[];
    importDetails: ImportDetail[];
    exports: string[];
    functions: string[];
    dependencies: string[];
    /** Structural hints for role detection: jsx, shebang, main, main-guard, reexport-only … */
    hints: string[];
    /** Comment-blanked source from the AST, when available (not persisted). */
    strippedText?: string;
}
type DepStyle = 'js' | 'python' | 'go' | 'dart';
export declare function npmPackageName(spec: string): string | null;
export declare function pythonTopModule(spec: string): string | null;
/** github.com/gin-gonic/gin/render → github.com/gin-gonic/gin; net/http stays net/http */
export declare function goModuleKey(spec: string): string;
export declare function dartDependencyKey(spec: string): string | null;
/** Dedupe and derive imports/dependencies. Shared by Tree-sitter and regex paths. */
export declare function finalizeExtracted(partial: Pick<Extracted, 'importDetails' | 'exports' | 'functions'> & {
    hints?: string[];
}, style: DepStyle): Extracted;
export declare function extractJsTsLike(source: string): Extracted;
export declare function extractPython(source: string): Extracted;
export declare function extractGo(source: string): Extracted;
export declare function extractDart(source: string): Extracted;
export {};
//# sourceMappingURL=regexExtract.d.ts.map