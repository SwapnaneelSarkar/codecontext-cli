/**
 * Tiny terminal UI: colors + a stderr spinner/progress line. No dependencies
 * (chalk 5 / ora 8 are ESM-only and crash `require()` on Node < 20.19).
 */
type Style = (s: string | number) => string;
export declare const c: {
    bold: Style;
    dim: Style;
    red: Style;
    green: Style;
    yellow: Style;
    blue: Style;
    magenta: Style;
    cyan: Style;
    white: Style;
    gray: Style;
};
export declare const sym: {
    ok: string;
    fail: string;
    warn: string;
    info: string;
    arrow: string;
};
export declare function formatMs(ms: number): string;
export declare function formatCount(n: number): string;
export declare function formatBytes(b: number): string;
/** ≈ tokens for code/markdown (chars / 4). */
export declare function formatTokens(chars: number): string;
export declare function bar(done: number, total: number, width?: number): string;
export interface Progress {
    /** Replace the live status line. */
    update(text: string): void;
    /** Print a permanent line above the status line. */
    log(line: string): void;
    succeed(text: string): void;
    fail(text: string): void;
    warn(text: string): void;
    info(text: string): void;
    stop(): void;
}
/**
 * Live status line on stderr. In a TTY it animates in place; otherwise it
 * prints status changes at most every few seconds so CI logs stay readable.
 */
export declare function createProgress(initial: string, opts?: {
    quiet?: boolean;
}): Progress;
export {};
//# sourceMappingURL=ui.d.ts.map