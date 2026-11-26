import { Command } from 'commander';

const BLOCK = `When working in this repository, read \`.ai-context/CLAUDE.md\` first (orientation: purpose, entry points, highest-impact files), then \`.ai-context/CONTEXT.md\` (key files, modules, dependencies, import cycles). For a specific topic run \`codecontext query "<topic>" --json\`. Per-file detail (resolved imports, functions, signals) is in \`.ai-context/files/*.json\`; the dependency graph is in \`.ai-context/graph.json\`.`;

export const promptCommand = new Command('prompt')
  .description('Print standard instructions for coding agents')
  .action(() => {
    console.log(BLOCK);
  });
