import * as fs from 'fs';
import * as path from 'path';
import type { CodeContextConfig } from '@codecontext/core';
import { DEFAULT_CONFIG } from '@codecontext/core';

const CONFIG_NAMES = ['.codecontextrc.json', '.codecontextrc'];

/** Default config for a new project: Gemini when a key is available, else local Ollama. */
export function defaultConfigForEnv(): CodeContextConfig {
  const base = JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as CodeContextConfig;
  if (hasGeminiKey()) {
    base.llm = { ...base.llm!, provider: 'gemini', model: 'gemini-3.5-flash-lite' };
    delete base.llm.ollamaUrl;
  }
  return base;
}

function hasGeminiKey(): boolean {
  return !!(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);
}

export function loadProjectConfig(
  projectRoot: string,
  onWarn?: (message: string) => void,
  onInfo?: (message: string) => void
): CodeContextConfig {
  let merged: CodeContextConfig = JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as CodeContextConfig;
  let explicitProvider = false;
  for (const name of CONFIG_NAMES) {
    const p = path.join(projectRoot, name);
    if (fs.existsSync(p)) {
      try {
        const raw = fs.readFileSync(p, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<CodeContextConfig>;
        explicitProvider = !!parsed.llm?.provider;
        merged = deepMerge(merged, parsed);
        break;
      } catch (e) {
        onWarn?.(
          `Ignoring ${name}: ${e instanceof Error ? e.message : String(e)} — using defaults.`
        );
        break;
      }
    }
  }
  // No provider pinned in config + a Gemini key in the environment → use Gemini.
  if (!explicitProvider && hasGeminiKey()) {
    merged.llm = { ...merged.llm!, provider: 'gemini', model: 'gemini-3.5-flash-lite' };
    onInfo?.('Using Gemini (GEMINI_API_KEY is set and no llm.provider is configured).');
  }
  return merged;
}

function deepMerge(
  base: CodeContextConfig,
  patch: Partial<CodeContextConfig>
): CodeContextConfig {
  return {
    ...base,
    ...patch,
    include: patch.include ?? base.include,
    exclude: patch.exclude ?? base.exclude,
    llm: { ...base.llm!, ...(patch.llm ?? {}) },
    scan: { ...base.scan!, ...(patch.scan ?? {}) },
  };
}
