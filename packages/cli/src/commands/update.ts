import { Command } from 'commander';
import { projectDirOption, resolveProjectRoot } from '../utils/projectRoot';
import { runGenerateWithUi } from './generateUi';

export const updateCommand = new Command('update')
  .description('Refresh .ai-context incrementally (only changed files are re-parsed / re-summarized)')
  .option('-d, --dir <path>', 'Project root (overrides positional [path])')
  .option('-p, --path <path>', 'Project root (same as --dir)')
  .option('--skip-llm', 'Skip LLM', false)
  .option('--yes', 'Skip the cost confirmation for paid APIs', false)
  .argument('[path]', 'Project directory')
  .action(async (
    positionalPath: string | undefined,
    options: {
      dir?: string;
      path?: string;
      skipLlm: boolean;
      yes: boolean;
    }
  ) => {
    const targetDir = resolveProjectRoot(positionalPath, projectDirOption(options));
    await runGenerateWithUi(
      { targetDir, skipLlm: options.skipLlm, yes: options.yes },
      { start: 'Updating CodeContext', done: 'Context updated', failed: 'Update failed' }
    );
  });
