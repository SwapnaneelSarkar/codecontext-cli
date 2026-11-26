/**
 * Lexer-lite helpers so regex extraction and heuristics ignore commented-out code.
 */
export type CommentStyle = 'js' | 'go' | 'dart' | 'python';
export interface StripOptions {
    /** Also blank string/template contents (quotes kept) — for structure scanning. */
    blankStrings?: boolean;
}
/**
 * Replace comments with spaces (newlines kept, so offsets and line numbers are
 * stable). String literals are kept verbatim unless `blankStrings` is set,
 * because import specifiers live in them.
 */
export declare function stripComments(src: string, style: CommentStyle, opts?: StripOptions): string;
/**
 * Prefix brace depth for every offset of a comment/string-blanked source.
 */
export declare function braceDepths(code: string): Int32Array;
/** Index of the bracket matching the opener at `open` (or -1). */
export declare function matchBracket(code: string, open: number): number;
/**
 * Leading documentation comment of a file (license / lint pragmas skipped).
 */
export declare function leadingDocComment(src: string, style: CommentStyle): string;
//# sourceMappingURL=sourceText.d.ts.map