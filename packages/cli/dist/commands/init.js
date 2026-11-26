"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.initCommand = void 0;
const commander_1 = require("commander");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const loadConfig_1 = require("../config/loadConfig");
const projectRoot_1 = require("../utils/projectRoot");
const ui_1 = require("../utils/ui");
exports.initCommand = new commander_1.Command('init')
    .description('Initialize .ai-context folder and default config in your project')
    .option('-d, --dir <path>', 'Project root (overrides positional [path])')
    .option('-p, --path <path>', 'Project root (same as --dir)')
    .argument('[path]', 'Project directory to initialize')
    .action(async (positionalPath, options) => {
    const projectRoot = (0, projectRoot_1.resolveProjectRoot)(positionalPath, (0, projectRoot_1.projectDirOption)(options));
    try {
        const contextDir = path.join(projectRoot, '.ai-context');
        fs.mkdirSync(contextDir, { recursive: true });
        fs.mkdirSync(path.join(contextDir, 'files'), { recursive: true });
        fs.mkdirSync(path.join(contextDir, 'cache'), { recursive: true });
        const rcPath = path.join(projectRoot, '.codecontextrc.json');
        const rcExisted = fs.existsSync(rcPath);
        if (!rcExisted) {
            fs.writeFileSync(rcPath, JSON.stringify((0, loadConfig_1.defaultConfigForEnv)(), null, 2) + '\n');
        }
        const gitignorePath = path.join(projectRoot, '.gitignore');
        const cacheLine = '\n# CodeContext local cache (keep generated JSON if you prefer)\n.ai-context/cache/\n';
        if (fs.existsSync(gitignorePath)) {
            const g = fs.readFileSync(gitignorePath, 'utf-8');
            if (!g.includes('.ai-context/cache')) {
                fs.appendFileSync(gitignorePath, cacheLine);
            }
        }
        else {
            fs.writeFileSync(path.join(projectRoot, '.gitignore'), cacheLine.trimStart());
        }
        console.log(`${ui_1.sym.ok} CodeContext initialized`);
        console.log(ui_1.c.gray(`\n  Context folder: ${ui_1.c.white(contextDir)}`));
        console.log(ui_1.c.gray(`  Config:         ${ui_1.c.white(rcPath)}${rcExisted ? ' (kept existing)' : ''} — LLM provider/model, scan options`));
        console.log(ui_1.c.gray('\n  Next: `codecontext generate` (add --skip-llm for a fast parser-only pass).\n' +
            '  Commit `.ai-context/` (except cache/) if you want agents to share context.\n'));
    }
    catch (error) {
        console.error(`${ui_1.sym.fail} ${ui_1.c.red('Failed to initialize CodeContext')}`);
        if (error instanceof Error) {
            console.error(ui_1.c.red(`  ${error.message}`));
        }
        process.exit(1);
    }
});
//# sourceMappingURL=init.js.map