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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.shouldHardExclude = shouldHardExclude;
exports.scanProject = scanProject;
exports.scanFiles = scanFiles;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const ignore_1 = __importDefault(require("ignore"));
const DEFAULT_IGNORE = `
node_modules/
.git/
.ai-context/
.next/
.nuxt/
.svelte-kit/
.output/
.vercel/
.expo/
dist/
build/
out/
coverage/
.turbo/
.cache/
__pycache__/
.venv/
venv/
.tox/
.mypy_cache/
.pytest_cache/
site-packages/
vendor/
*.log
*.min.js
*.bundle.js
.env
.env.*
!.env.example
ios/Pods/
ios/.symlinks/
android/.gradle/
android/build/
.dart_tool/
.flutter-plugins
.flutter-plugins-dependencies
pubspec.lock
**/*.g.dart
**/*.freezed.dart
**/*.pb.go
`;
const SOURCE_EXTENSIONS = new Set([
    'ts',
    'tsx',
    'mts',
    'cts',
    'js',
    'jsx',
    'mjs',
    'cjs',
    'py',
    'go',
    'dart',
]);
/** Project manifests the resolver needs (workspace packages, path aliases, modules). */
const MANIFEST_NAMES = new Set([
    'package.json',
    'tsconfig.json',
    'jsconfig.json',
    'go.mod',
    'pubspec.yaml',
]);
/**
 * Paths always skipped, even if .gitignore negates them (Pods, build outputs, etc.).
 */
function shouldHardExclude(relativePosixPath, baseName) {
    const norm = relativePosixPath.replace(/\\/g, '/');
    const segments = norm.split('/').filter(Boolean);
    const segmentBlocklist = new Set([
        'node_modules',
        '.git',
        '.ai-context',
        '.dart_tool',
        '__pycache__',
        'site-packages',
    ]);
    for (const seg of segments) {
        if (segmentBlocklist.has(seg))
            return true;
    }
    if (/(^|\/)ios\/Pods(\/|$)/.test(norm))
        return true;
    if (/(^|\/)ios\/\.symlinks(\/|$)/.test(norm))
        return true;
    if (/(^|\/)android\/\.gradle(\/|$)/.test(norm))
        return true;
    if (norm === 'android/build' || norm.startsWith('android/build/'))
        return true;
    if (norm === 'build' || norm.startsWith('build/'))
        return true;
    if (baseName === '.flutter-plugins' ||
        baseName === '.flutter-plugins-dependencies' ||
        baseName === 'pubspec.lock') {
        return true;
    }
    if (baseName.endsWith('.g.dart') || baseName.endsWith('.freezed.dart')) {
        return true;
    }
    return false;
}
function readIgnoreFile(p) {
    try {
        return fs.readFileSync(p, 'utf-8');
    }
    catch {
        return null;
    }
}
function isSourceFile(name) {
    const dot = name.lastIndexOf('.');
    return dot >= 0 && SOURCE_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}
/** Like git: the deepest .gitignore with a matching rule decides, so `!x` can re-include. */
function ignoredBy(layers, rel) {
    for (let i = layers.length - 1; i >= 0; i--) {
        const l = layers[i];
        const sub = l.base ? rel.slice(l.base.length + 1) : rel;
        if (!sub)
            continue;
        const r = l.ig.test(sub);
        if (r.ignored)
            return true;
        if (r.unignored)
            return false;
    }
    return false;
}
/**
 * Walk the project and return source files plus resolver manifests.
 * Honors nested .gitignore files, .codecontextignore and config include/exclude.
 */
async function scanProject(targetDir, options = {}) {
    const files = [];
    const manifests = [];
    const skippedLarge = [];
    const followSymlinks = options.followSymlinks === true;
    const maxBytes = (options.maxFileSizeKb ?? 1024) * 1024;
    const root = (0, ignore_1.default)().add(DEFAULT_IGNORE);
    const cc = readIgnoreFile(path.join(targetDir, '.codecontextignore'));
    if (cc)
        root.add(cc);
    if (options.exclude?.length)
        root.add(options.exclude);
    const includePatterns = (options.include ?? []).filter((p) => p !== '**/*' && p !== '**');
    const include = includePatterns.length ? (0, ignore_1.default)().add(includePatterns) : null;
    const visited = new Set();
    function walkDir(dir, rel, layers) {
        if (followSymlinks) {
            try {
                const real = fs.realpathSync(dir);
                if (visited.has(real))
                    return;
                visited.add(real);
            }
            catch {
                return;
            }
        }
        let entries;
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        }
        catch {
            return;
        }
        const gi = readIgnoreFile(path.join(dir, '.gitignore'));
        const here = gi ? [...layers, { base: rel, ig: (0, ignore_1.default)().add(gi) }] : layers;
        for (const entry of entries) {
            const fullPath = path.join(dir, entry.name);
            const relativePath = rel ? `${rel}/${entry.name}` : entry.name;
            let isDir = entry.isDirectory();
            let isFile = entry.isFile();
            if (entry.isSymbolicLink()) {
                if (!followSymlinks)
                    continue;
                try {
                    const st = fs.statSync(fullPath);
                    isDir = st.isDirectory();
                    isFile = st.isFile();
                }
                catch {
                    continue;
                }
            }
            if (shouldHardExclude(relativePath, entry.name))
                continue;
            if (isDir) {
                if (root.ignores(`${relativePath}/`) || ignoredBy(here, `${relativePath}/`))
                    continue;
                walkDir(fullPath, relativePath, here);
                continue;
            }
            if (!isFile)
                continue;
            if (MANIFEST_NAMES.has(entry.name)) {
                manifests.push(relativePath);
                continue;
            }
            if (!isSourceFile(entry.name))
                continue;
            if (root.ignores(relativePath) || ignoredBy(here, relativePath))
                continue;
            if (include && !include.ignores(relativePath))
                continue;
            let st;
            try {
                st = fs.statSync(fullPath);
            }
            catch {
                continue;
            }
            if (st.size > maxBytes) {
                skippedLarge.push(relativePath);
                continue;
            }
            files.push({ absPath: fullPath, relPath: relativePath, size: st.size, mtimeMs: st.mtimeMs });
        }
    }
    walkDir(targetDir, '', []);
    files.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
    manifests.sort();
    return { files, manifests, skippedLarge };
}
/**
 * Recursively scan directory and return source file paths (absolute).
 */
async function scanFiles(targetDir, options = {}) {
    return (await scanProject(targetDir, options)).files.map((f) => f.absPath);
}
//# sourceMappingURL=fileScanner.js.map