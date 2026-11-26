import { Command } from 'commander';
import { projectDirOption, resolveProjectRoot } from '../utils/projectRoot';
import { runGenerateWithUi } from './generateUi';

const intArg = (v: string) => {
  const n = parseInt(v, 10);
  if (Number.isNaN(n) || n < 0) throw new Error(`Expected a non-negative number, got "${v}"`);
  return n;
};

export const generateCommand = new Command('generate')
  .description('Scan codebase and generate AI-friendly context (unchanged files are reused)')
  .option('-d, --dir <path>', 'Project root (overrides positional [path])')
  .option('-p, --path <path>', 'Project root (same as --dir)')
  .option('--skip-llm', 'Skip LLM summarization (parser summaries only)', false)
  .option('--dry-run', 'Show what would be summarized and the estimated cost; write nothing')
  .option('--yes', 'Skip the cost confirmation for paid APIs')
  .option('--max-files <n>', 'Maximum files to process', intArg, 0)
  .option('--concurrency <n>', 'Parallel LLM requests', intArg)
  .option('--anthropic-api-key <key>', 'Anthropic API key (prefer env)')
  .option('--openai-api-key <key>', 'OpenAI API key (prefer env)')
  .option('--gemini-api-key <key>', 'Gemini API key (prefer GEMINI_API_KEY env)')
  .option('--clear-cache', 'Ignore parse + LLM caches and rebuild everything', false)
  .option('--debug-llm', 'Print LLM debug info to stderr', false)
  .argument('[path]', 'Project directory to scan')
  .action(async (positionalPath: string | undefined, options: {
    dir?: string;
    path?: string;
    skipLlm: boolean;
    dryRun?: boolean;
    yes?: boolean;
    maxFiles: number;
    concurrency?: number;
    anthropicApiKey?: string;
    openaiApiKey?: string;
    geminiApiKey?: string;
    clearCache?: boolean;
    debugLlm?: boolean;
  }) => {
    const targetDir = resolveProjectRoot(positionalPath, projectDirOption(options));
    await runGenerateWithUi(
      {
        targetDir,
        skipLlm: options.skipLlm,
        dryRun: options.dryRun,
        yes: options.yes,
        maxFiles: options.maxFiles,
        concurrency: options.concurrency,
        anthropicApiKey: options.anthropicApiKey,
        openaiApiKey: options.openaiApiKey,
        geminiApiKey: options.geminiApiKey,
        clearCache: options.clearCache,
        debugLlm: options.debugLlm,
      },
      { start: 'Generating CodeContext', done: 'CodeContext generated', failed: 'Failed to generate CodeContext' }
    );
  });
