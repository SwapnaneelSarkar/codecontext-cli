import { Command } from 'commander';
import * as fs from 'fs';
import * as path from 'path';
import { defaultConfigForEnv } from '../config/loadConfig';
import { projectDirOption, resolveProjectRoot } from '../utils/projectRoot';
import { c, sym } from '../utils/ui';

export const initCommand = new Command('init')
  .description('Initialize .ai-context folder and default config in your project')
  .option('-d, --dir <path>', 'Project root (overrides positional [path])')
  .option('-p, --path <path>', 'Project root (same as --dir)')
  .argument('[path]', 'Project directory to initialize')
  .action(async (positionalPath: string | undefined, options: { dir?: string; path?: string }) => {
    const projectRoot = resolveProjectRoot(positionalPath, projectDirOption(options));
    try {
      const contextDir = path.join(projectRoot, '.ai-context');

      fs.mkdirSync(contextDir, { recursive: true });
      fs.mkdirSync(path.join(contextDir, 'files'), { recursive: true });
      fs.mkdirSync(path.join(contextDir, 'cache'), { recursive: true });

      const rcPath = path.join(projectRoot, '.codecontextrc.json');
      const rcExisted = fs.existsSync(rcPath);
      if (!rcExisted) {
        fs.writeFileSync(rcPath, JSON.stringify(defaultConfigForEnv(), null, 2) + '\n');
      }

      const gitignorePath = path.join(projectRoot, '.gitignore');
      const cacheLine = '\n# CodeContext local cache (keep generated JSON if you prefer)\n.ai-context/cache/\n';
      if (fs.existsSync(gitignorePath)) {
        const g = fs.readFileSync(gitignorePath, 'utf-8');
        if (!g.includes('.ai-context/cache')) {
          fs.appendFileSync(gitignorePath, cacheLine);
        }
      } else {
        fs.writeFileSync(
          path.join(projectRoot, '.gitignore'),
          cacheLine.trimStart()
        );
      }

      console.log(`${sym.ok} CodeContext initialized`);
      console.log(c.gray(`\n  Context folder: ${c.white(contextDir)}`));
      console.log(
        c.gray(`  Config:         ${c.white(rcPath)}${rcExisted ? ' (kept existing)' : ''} — LLM provider/model, scan options`)
      );
      console.log(
        c.gray(
          '\n  Next: `codecontext generate` (add --skip-llm for a fast parser-only pass).\n' +
            '  Commit `.ai-context/` (except cache/) if you want agents to share context.\n'
        )
      );
    } catch (error) {
      console.error(`${sym.fail} ${c.red('Failed to initialize CodeContext')}`);
      if (error instanceof Error) {
        console.error(c.red(`  ${error.message}`));
      }
      process.exit(1);
    }
  });
