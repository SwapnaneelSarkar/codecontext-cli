"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.updateCommand = void 0;
const commander_1 = require("commander");
const projectRoot_1 = require("../utils/projectRoot");
const generateUi_1 = require("./generateUi");
exports.updateCommand = new commander_1.Command('update')
    .description('Refresh .ai-context incrementally (only changed files are re-parsed / re-summarized)')
    .option('-d, --dir <path>', 'Project root (overrides positional [path])')
    .option('-p, --path <path>', 'Project root (same as --dir)')
    .option('--skip-llm', 'Skip LLM', false)
    .option('--yes', 'Skip the cost confirmation for paid APIs', false)
    .argument('[path]', 'Project directory')
    .action(async (positionalPath, options) => {
    const targetDir = (0, projectRoot_1.resolveProjectRoot)(positionalPath, (0, projectRoot_1.projectDirOption)(options));
    await (0, generateUi_1.runGenerateWithUi)({ targetDir, skipLlm: options.skipLlm, yes: options.yes }, { start: 'Updating CodeContext', done: 'Context updated', failed: 'Update failed' });
});
//# sourceMappingURL=update.js.map