import type { CodeContextConfig } from '@codecontext/core';
/** Default config for a new project: Gemini when a key is available, else local Ollama. */
export declare function defaultConfigForEnv(): CodeContextConfig;
export declare function loadProjectConfig(projectRoot: string, onWarn?: (message: string) => void, onInfo?: (message: string) => void): CodeContextConfig;
//# sourceMappingURL=loadConfig.d.ts.map