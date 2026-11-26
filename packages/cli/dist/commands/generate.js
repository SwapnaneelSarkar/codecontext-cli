"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateCommand = void 0;
const commander_1 = require("commander");
const projectRoot_1 = require("../utils/projectRoot");
const generateUi_1 = require("./generateUi");
const intArg = (v) => {
    const n = parseInt(v, 10);
    if (Number.isNaN(n) || n < 0)
        throw new Error(`Expected a non-negative number, got "${v}"`);
    return n;
};
exports.generateCommand = new commander_1.Command('generate')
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
    .action(async (positionalPath, options) => {
    const targetDir = (0, projectRoot_1.resolveProjectRoot)(positionalPath, (0, projectRoot_1.projectDirOption)(options));
    await (0, generateUi_1.runGenerateWithUi)({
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
    }, { start: 'Generating CodeContext', done: 'CodeContext generated', failed: 'Failed to generate CodeContext' });
});
//# sourceMappingURL=generate.js.map