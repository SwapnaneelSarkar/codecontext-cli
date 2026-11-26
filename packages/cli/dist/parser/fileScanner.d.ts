export interface ScanOptions {
    followSymlinks?: boolean;
    /** Skip files larger than this (generated / minified). Default 1024. */
    maxFileSizeKb?: number;
    /** Extra gitignore-style patterns (from `.codecontextrc.json` `exclude`). */
    exclude?: string[];
    /** gitignore-style allow-list (from `include`); `**\/*` means everything. */
    include?: string[];
}
export interface ScannedFile {
    absPath: string;
    /** POSIX path relative to the scan root */
    relPath: string;
    size: number;
    mtimeMs: number;
}
export interface ScanResult {
    files: ScannedFile[];
    /** Relative POSIX paths of manifest files (package.json, tsconfig.json, go.mod, …) */
    manifests: string[];
    /** Source files skipped for exceeding `maxFileSizeKb` */
    skippedLarge: string[];
}
/**
 * Paths always skipped, even if .gitignore negates them (Pods, build outputs, etc.).
 */
export declare function shouldHardExclude(relativePosixPath: string, baseName: string): boolean;
/**
 * Walk the project and return source files plus resolver manifests.
 * Honors nested .gitignore files, .codecontextignore and config include/exclude.
 */
export declare function scanProject(targetDir: string, options?: ScanOptions): Promise<ScanResult>;
/**
 * Recursively scan directory and return source file paths (absolute).
 */
export declare function scanFiles(targetDir: string, options?: ScanOptions): Promise<string[]>;
//# sourceMappingURL=fileScanner.d.ts.map