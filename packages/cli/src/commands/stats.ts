import { Command } from 'commander';
import * as fs from 'fs';
import * as path from 'path';
import { projectDirOption, resolveProjectRoot } from '../utils/projectRoot';
import { c, formatBytes, formatCount, formatTokens } from '../utils/ui';
import { loadIndex } from './query';

export const statsCommand = new Command('stats')
  .description('Show coverage and quality stats for generated .ai-context')
  .option('-d, --dir <path>', 'Project root (overrides positional [path])')
  .option('-p, --path <path>', 'Project root (same as --dir)')
  .option('--json', 'Print stats as JSON', false)
  .argument('[path]', 'Project directory')
  .action((positionalPath: string | undefined, options: { dir?: string; path?: string; json: boolean }) => {
    const root = resolveProjectRoot(positionalPath, projectDirOption(options));
    const index = loadIndex(root);
    const ctxDir = path.join(root, '.ai-context');

    const langs = new Map<string, number>();
    const roles = new Map<string, number>();
    let llmFiles = 0;
    let syntaxErrors = 0;
    for (const f of index.files) {
      langs.set(f.language, (langs.get(f.language) ?? 0) + 1);
      const role = f.tags?.find((t) => t.startsWith('role:'))?.slice(5) ?? 'unknown';
      roles.set(role, (roles.get(role) ?? 0) + 1);
      // Any provider tag (llm:gemini, llm:ollama, …) or a cache hit — not skipped/trivial/error outcomes.
      if (f.diagnostics?.some((d) => /^llm:/.test(d) && !/^llm:(skipped|trivial|unavailable|error|parse-error)$/.test(d))) {
        llmFiles++;
      }
      if (f.diagnostics?.includes('parse:syntax-error')) syntaxErrors++;
    }
    const fanIn = new Map<string, number>();
    const idToPath = new Map(index.graph.nodes.filter((n) => n.filePath).map((n) => [n.id, n.filePath!]));
    for (const e of index.graph.edges) {
      if (e.relation !== 'imports') continue;
      const p = idToPath.get(e.target);
      if (p) fanIn.set(p, (fanIn.get(p) ?? 0) + 1);
    }
    const topFanIn = [...fanIn.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
    const size = (name: string) => {
      try {
        return fs.statSync(path.join(ctxDir, name)).size;
      } catch {
        return 0;
      }
    };
    const st = index.stats;
    const data = {
      projectName: index.projectName,
      generatedAt: index.generatedAt,
      schemaVersion: index.schemaVersion,
      cliVersion: index.cliVersion,
      files: index.totalFiles,
      languages: Object.fromEntries(langs),
      roles: Object.fromEntries([...roles.entries()].sort((a, b) => b[1] - a[1])),
      imports: st ? { local: st.localImports, resolved: st.resolvedImports } : undefined,
      importEdges: index.graph.edges.filter((e) => e.relation === 'imports').length,
      llmSummarized: llmFiles,
      syntaxErrors,
      topImported: topFanIn.map(([p, n]) => ({ filePath: p, importedBy: n })),
      warnings: index.warnings ?? [],
      sizes: {
        sourceBytes: st?.sourceBytes,
        indexJson: size('index.json'),
        contextMd: size('CONTEXT.md'),
        claudeMd: size('CLAUDE.md'),
      },
    };

    if (options.json) {
      console.log(JSON.stringify(data, null, 2));
      return;
    }

    const row = (k: string, v: string) => console.log(`  ${c.gray(k.padEnd(12))} ${v}`);
    console.log(c.cyan(c.bold(`\n${index.projectName}`)));
    console.log(c.gray(`  generated ${index.generatedAt} · schema ${index.schemaVersion} · cli ${index.cliVersion ?? '?'}\n`));
    row('Files', `${formatCount(index.totalFiles)} (${[...langs.entries()].map(([l, n]) => `${l} ${n}`).join(' · ')})`);
    row('Roles', [...roles.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([r, n]) => `${r} ${n}`).join(' · '));
    if (st) {
      const pct = st.localImports ? ((100 * st.resolvedImports) / st.localImports).toFixed(1) : '—';
      row('Imports', `${formatCount(st.resolvedImports)}/${formatCount(st.localImports)} local resolved (${pct}%)`);
    }
    row('Graph', `${formatCount(data.importEdges)} import edges · ${formatCount(index.graph.nodes.length)} nodes`);
    row('Summaries', `${formatCount(llmFiles)} LLM · ${formatCount(index.totalFiles - llmFiles)} parser-only`);
    if (syntaxErrors) row('Syntax', c.yellow(`${syntaxErrors} file(s) parsed with syntax errors`));
    if (st?.sourceBytes) {
      const ctx = data.sizes.contextMd + data.sizes.claudeMd;
      row(
        'Context',
        `CLAUDE.md + CONTEXT.md ≈ ${formatTokens(ctx)} tokens vs ≈ ${formatTokens(st.sourceBytes)} raw · index.json ${formatBytes(data.sizes.indexJson)}`
      );
    }
    if (topFanIn.length) {
      console.log(`\n  ${c.gray('Most imported')}`);
      for (const [p, n] of topFanIn) console.log(`    ${String(n).padStart(4)}  ${p}`);
    }
    if (data.warnings.length) {
      console.log(`\n  ${c.yellow(`Warnings (${data.warnings.length})`)}`);
      for (const w of data.warnings.slice(0, 20)) console.log(`    ${c.yellow('•')} ${w}`);
      if (data.warnings.length > 20) console.log(c.gray(`    … ${data.warnings.length - 20} more (use --json)`));
    }
    console.log('');
  });
