"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.promptCommand = void 0;
const commander_1 = require("commander");
const BLOCK = `When working in this repository, read \`.ai-context/CLAUDE.md\` first (orientation: purpose, entry points, highest-impact files), then \`.ai-context/CONTEXT.md\` (key files, modules, dependencies, import cycles). For a specific topic run \`codecontext query "<topic>" --json\`. Per-file detail (resolved imports, functions, signals) is in \`.ai-context/files/*.json\`; the dependency graph is in \`.ai-context/graph.json\`.`;
exports.promptCommand = new commander_1.Command('prompt')
    .description('Print standard instructions for coding agents')
    .action(() => {
    console.log(BLOCK);
});
//# sourceMappingURL=prompt.js.map