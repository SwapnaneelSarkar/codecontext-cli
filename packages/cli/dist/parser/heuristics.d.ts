/**
 * DB / API / framework hints. Package imports are the primary signal (precise);
 * source patterns only add what imports can't show (routes, raw SQL, widgets).
 * `text` must be comment-stripped so commented-out code never matches.
 */
export declare function detectDbAccess(text: string, lang: string, imports?: string[]): string[];
export declare function detectApiUsage(text: string, lang: string, imports?: string[], filePath?: string): string[];
/** Flutter/Dart framework signals merged into FileContext.apiUsage for Dart files. */
export declare function detectDartFlutterContext(text: string, imports?: string[]): string[];
//# sourceMappingURL=heuristics.d.ts.map