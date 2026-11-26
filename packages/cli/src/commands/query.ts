import { Command } from 'commander';
import * as fs from 'fs';
import * as path from 'path';
import type { ProjectIndex } from '@codecontext/core';
import { rankFilesByQuery } from '@codecontext/core';
import { projectDirOption, resolveProjectRoot } from '../utils/projectRoot';
import { c } from '../utils/ui';

export function loadIndex(root: string): ProjectIndex {
  const indexPath = path.join(root, '.ai-context', 'index.json');
  if (!fs.existsSync(indexPath)) {
    console.error(c.red(`No index at ${indexPath}. Run \`codecontext generate\` first.`));
    process.exit(1);
  }
  try {
    return JSON.parse(fs.readFileSync(indexPath, 'utf-8')) as ProjectIndex;
  } catch {
    console.error(c.red(`Failed to read ${indexPath} — re-run \`codecontext generate\`.`));
    process.exit(1);
  }
}

export const queryCommand = new Command('query')
  .description('Search generated context (BM25 over paths, symbols, purposes and summaries)')
  .option('-d, --dir <path>', 'Project root (overrides second positional [path])')
  .option('-p, --path <path>', 'Project root (same as --dir)')
  .option('-n, --limit <n>', 'Number of results', (v) => parseInt(v, 10), 10)
  .option('--json', 'Print results as JSON (for scripts and agents)', false)
  .argument('<question>', 'Question or keywords about your codebase')
  .argument('[path]', 'Project directory (default: current directory)')
  .action(
    (
      question: string,
      positionalPath: string | undefined,
      options: { dir?: string; path?: string; limit: number; json: boolean }
    ) => {
      const root = resolveProjectRoot(positionalPath, projectDirOption(options));
      const index = loadIndex(root);
      const ranked = rankFilesByQuery(question, index.files, options.limit || 10);
      const byPath = new Map(index.files.map((f) => [f.filePath, f]));

      if (options.json) {
        console.log(
          JSON.stringify(
            ranked.map((r) => {
              const f = byPath.get(r.filePath);
              return {
                filePath: r.filePath,
                score: Number(r.score.toFixed(3)),
                purpose: f?.purpose,
                summary: f?.summary,
                exports: f?.exports.slice(0, 20),
              };
            }),
            null,
            2
          )
        );
        return;
      }

      if (ranked.length === 0) {
        console.log(c.yellow(`No matches for "${question}".`));
        return;
      }
      console.log(c.cyan(`\nTop ${ranked.length} for: "${question}"\n`));
      const top = ranked[0].score;
      for (const r of ranked) {
        const f = byPath.get(r.filePath);
        const rel = Math.round((r.score / top) * 100);
        console.log(`${c.bold(r.filePath)} ${c.gray(`${rel}%`)}`);
        if (f?.purpose) console.log(`  ${f.purpose}`);
        if (f?.summary && f.summary !== f.purpose) console.log(c.gray(`  ${f.summary.slice(0, 220)}${f.summary.length > 220 ? '…' : ''}`));
        console.log('');
      }
    }
  );
