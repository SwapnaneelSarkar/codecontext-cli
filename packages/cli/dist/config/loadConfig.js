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
exports.defaultConfigForEnv = defaultConfigForEnv;
exports.loadProjectConfig = loadProjectConfig;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const core_1 = require("@codecontext/core");
const CONFIG_NAMES = ['.codecontextrc.json', '.codecontextrc'];
/** Default config for a new project: Gemini when a key is available, else local Ollama. */
function defaultConfigForEnv() {
    const base = JSON.parse(JSON.stringify(core_1.DEFAULT_CONFIG));
    if (hasGeminiKey()) {
        base.llm = { ...base.llm, provider: 'gemini', model: 'gemini-3.5-flash-lite' };
        delete base.llm.ollamaUrl;
    }
    return base;
}
function hasGeminiKey() {
    return !!(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);
}
function loadProjectConfig(projectRoot, onWarn, onInfo) {
    let merged = JSON.parse(JSON.stringify(core_1.DEFAULT_CONFIG));
    let explicitProvider = false;
    for (const name of CONFIG_NAMES) {
        const p = path.join(projectRoot, name);
        if (fs.existsSync(p)) {
            try {
                const raw = fs.readFileSync(p, 'utf-8');
                const parsed = JSON.parse(raw);
                explicitProvider = !!parsed.llm?.provider;
                merged = deepMerge(merged, parsed);
                break;
            }
            catch (e) {
                onWarn?.(`Ignoring ${name}: ${e instanceof Error ? e.message : String(e)} — using defaults.`);
                break;
            }
        }
    }
    // No provider pinned in config + a Gemini key in the environment → use Gemini.
    if (!explicitProvider && hasGeminiKey()) {
        merged.llm = { ...merged.llm, provider: 'gemini', model: 'gemini-3.5-flash-lite' };
        onInfo?.('Using Gemini (GEMINI_API_KEY is set and no llm.provider is configured).');
    }
    return merged;
}
function deepMerge(base, patch) {
    return {
        ...base,
        ...patch,
        include: patch.include ?? base.include,
        exclude: patch.exclude ?? base.exclude,
        llm: { ...base.llm, ...(patch.llm ?? {}) },
        scan: { ...base.scan, ...(patch.scan ?? {}) },
    };
}
//# sourceMappingURL=loadConfig.js.map