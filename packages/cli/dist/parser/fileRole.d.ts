/**
 * Classify a file's role from its path, extracted symbols and framework hints,
 * and turn that into a one-line purpose when the file has no doc comment.
 */
export type FileRole = 'test' | 'config' | 'types' | 'barrel' | 'entrypoint' | 'cli' | 'route' | 'page' | 'layout' | 'middleware' | 'component' | 'hook' | 'model' | 'migration' | 'widget' | 'screen' | 'state' | 'repository' | 'service' | 'controller' | 'util' | 'script' | 'module';
export interface RoleInput {
    filePath: string;
    language: string;
    exports: string[];
    functions: string[];
    imports: string[];
    apiUsage: string[];
    hints: string[];
}
export declare function detectRole(f: RoleInput): FileRole;
/** One-line purpose derived from structure (used when there's no doc comment / LLM). */
export declare function describePurpose(role: FileRole, f: RoleInput): string;
//# sourceMappingURL=fileRole.d.ts.map