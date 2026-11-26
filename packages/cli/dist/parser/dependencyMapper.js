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
exports.mapDependencies = mapDependencies;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const sourceText_1 = require("./sourceText");
const regexExtract_1 = require("./regexExtract");
const posix = path.posix;
const JS_EXTS = ['.ts', '.tsx', '.d.ts', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts'];
const JS_SWAP = {
    '.js': ['.ts', '.tsx'],
    '.jsx': ['.tsx'],
    '.mjs': ['.mts'],
    '.cjs': ['.cts'],
};
const SOURCE_EXT_RE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|py|go|dart)$/;
/** Relative imports of non-code assets — not counted as unresolved local imports. */
const ASSET_EXT_RE = /\.(css|scss|sass|less|styl|pcss|json|json5|svg|png|jpe?g|gif|webp|avif|ico|bmp|woff2?|ttf|otf|eot|mp[34]|webm|wav|ogg|md|mdx|html?|txt|ya?ml|toml|wasm|graphql|gql|glsl|vert|frag|csv|node)$/i;
/** Parent directory as a relative POSIX path ('' for the project root). */
function parentDir(p) {
    const d = posix.dirname(p);
    return d === '.' ? '' : d;
}
function readJsonc(absPath) {
    try {
        const text = (0, sourceText_1.stripComments)(fs.readFileSync(absPath, 'utf-8'), 'js').replace(/,(\s*[}\]])/g, '$1');
        return JSON.parse(text);
    }
    catch {
        return null;
    }
}
function collectStrings(v, out) {
    if (typeof v === 'string')
        out.push(v);
    else if (Array.isArray(v))
        v.forEach((x) => collectStrings(x, out));
    else if (v && typeof v === 'object')
        Object.values(v).forEach((x) => collectStrings(x, out));
}
/** dist/index.js → [dist/index.js, src/index] so workspace imports land on source. */
function distToSrc(p) {
    const clean = p.replace(/^\.\//, '');
    const noExt = clean.replace(/\.(d\.ts|[cm]?[jt]sx?)$/, '');
    const out = [clean, noExt];
    const m = /^(dist|build|lib|out|esm|cjs)\/(.*)$/.exec(noExt);
    if (m)
        out.push(`src/${m[2]}`, `src/${m[2].replace(/^(esm|cjs)\//, '')}`);
    return out;
}
class ProjectResolver {
    constructor(root, files, manifests) {
        Object.defineProperty(this, "root", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: root
        });
        Object.defineProperty(this, "files", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: void 0
        });
        Object.defineProperty(this, "dirFiles", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: new Map()
        });
        Object.defineProperty(this, "dirs", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: new Set()
        });
        Object.defineProperty(this, "tsconfigDirs", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: new Set()
        });
        Object.defineProperty(this, "tsconfigCache", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: new Map()
        });
        Object.defineProperty(this, "nearestCache", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: new Map()
        });
        Object.defineProperty(this, "workspace", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: new Map()
        });
        Object.defineProperty(this, "goModules", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: []
        });
        Object.defineProperty(this, "dartPackages", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: new Map()
        });
        this.files = new Set(files);
        for (const f of files) {
            const d = posix.dirname(f);
            const list = this.dirFiles.get(d) ?? [];
            list.push(f);
            this.dirFiles.set(d, list);
            for (let x = d; x !== '.' && !this.dirs.has(x); x = posix.dirname(x))
                this.dirs.add(x);
        }
        for (const m of manifests) {
            const dir = posix.dirname(m) === '.' ? '' : posix.dirname(m);
            const base = posix.basename(m);
            if (base === 'tsconfig.json' || base === 'jsconfig.json')
                this.tsconfigDirs.add(dir);
            else if (base === 'package.json')
                this.addWorkspacePackage(m, dir);
            else if (base === 'go.mod')
                this.addGoModule(m, dir);
            else if (base === 'pubspec.yaml')
                this.addDartPackage(m, dir);
        }
        this.goModules.sort((a, b) => b.module.length - a.module.length);
    }
    abs(rel) {
        return path.join(this.root, rel);
    }
    addWorkspacePackage(manifest, dir) {
        const pkg = readJsonc(this.abs(manifest));
        const name = typeof pkg?.name === 'string' ? pkg.name : null;
        if (!pkg || !name)
            return;
        const entries = [];
        for (const key of ['source', 'module', 'main', 'types', 'typings']) {
            if (typeof pkg[key] === 'string')
                entries.push(...distToSrc(pkg[key]));
        }
        const exportsMap = {};
        const ex = pkg.exports;
        if (typeof ex === 'string' || Array.isArray(ex)) {
            exportsMap['.'] = [];
            collectStrings(ex, exportsMap['.']);
        }
        else if (ex && typeof ex === 'object') {
            const keys = Object.keys(ex);
            if (keys.some((k) => k.startsWith('.'))) {
                for (const k of keys) {
                    exportsMap[k] = [];
                    collectStrings(ex[k], exportsMap[k]);
                }
            }
            else {
                exportsMap['.'] = [];
                collectStrings(ex, exportsMap['.']);
            }
        }
        for (const t of exportsMap['.'] ?? [])
            entries.push(...distToSrc(t));
        entries.push('src/index', 'index', 'lib/index');
        this.workspace.set(name, { name, dir, entries, exportsMap });
    }
    addGoModule(manifest, dir) {
        try {
            const m = /^module\s+(\S+)/m.exec(fs.readFileSync(this.abs(manifest), 'utf-8'));
            if (m)
                this.goModules.push({ module: m[1], dir });
        }
        catch {
            /* unreadable */
        }
    }
    addDartPackage(manifest, dir) {
        try {
            const m = /^name:\s*([\w]+)/m.exec(fs.readFileSync(this.abs(manifest), 'utf-8'));
            if (m)
                this.dartPackages.set(m[1], dir);
        }
        catch {
            /* unreadable */
        }
    }
    // ---------------------------------------------------------------- JS / TS
    /** `dirOnly`: specifier names a directory (`.`, `..`, `./x/`) — only index files count. */
    probeJs(base, dirOnly = false) {
        const n = posix.normalize(base).replace(/^\.\//, '');
        if (n.startsWith('..'))
            return null;
        const b = n === '.' ? '' : n.replace(/\/$/, '');
        if (dirOnly) {
            const index = b ? `${b}/index` : 'index';
            for (const e of JS_EXTS)
                if (this.files.has(index + e))
                    return index + e;
            return null;
        }
        if (this.files.has(b) && SOURCE_EXT_RE.test(b))
            return b;
        const ext = posix.extname(b);
        for (const swap of JS_SWAP[ext] ?? []) {
            const c = b.slice(0, -ext.length) + swap;
            if (this.files.has(c))
                return c;
        }
        if (b)
            for (const e of JS_EXTS)
                if (this.files.has(b + e))
                    return b + e;
        const index = b ? `${b}/index` : 'index';
        for (const e of JS_EXTS)
            if (this.files.has(index + e))
                return index + e;
        return null;
    }
    loadTsconfig(dir) {
        if (this.tsconfigCache.has(dir))
            return this.tsconfigCache.get(dir);
        let result = null;
        for (const name of ['tsconfig.json', 'jsconfig.json']) {
            const file = path.join(this.root, dir, name);
            if (!fs.existsSync(file))
                continue;
            result = this.readTsconfigFile(file, new Set());
            if (result)
                break;
        }
        this.tsconfigCache.set(dir, result);
        return result;
    }
    readTsconfigFile(absFile, seen) {
        seen.add(absFile);
        const json = readJsonc(absFile);
        if (!json)
            return null;
        const cfgDir = posix.normalize(path.relative(this.root, path.dirname(absFile)).split(path.sep).join('/'));
        const rel = cfgDir === '.' ? '' : cfgDir;
        let inherited = null;
        const ext = json.extends;
        for (const e of Array.isArray(ext) ? ext : ext ? [ext] : []) {
            if (typeof e !== 'string')
                continue;
            let target = null;
            if (e.startsWith('.')) {
                target = path.resolve(path.dirname(absFile), e);
                if (!target.endsWith('.json'))
                    target += '.json';
            }
            else {
                try {
                    target = require.resolve(e, { paths: [path.dirname(absFile)] });
                }
                catch {
                    target = null;
                }
            }
            if (target && fs.existsSync(target) && !seen.has(target)) {
                inherited = this.readTsconfigFile(target, seen) ?? inherited;
            }
        }
        const co = (json.compilerOptions ?? {});
        const baseUrl = typeof co.baseUrl === 'string' ? posix.normalize(posix.join(rel, co.baseUrl)) : inherited?.baseUrl ?? null;
        // TS: `paths` are relative to the effective baseUrl when one is set (even if a
        // child config sets it), otherwise to the config file that declares them.
        if (co.paths && typeof co.paths === 'object') {
            return {
                baseUrl,
                pathsDir: rel,
                paths: Object.entries(co.paths).filter(([, v]) => Array.isArray(v)),
            };
        }
        if (inherited)
            return { ...inherited, baseUrl };
        return baseUrl ? { baseUrl, pathsDir: rel, paths: [] } : null;
    }
    /** Like TypeScript: the closest tsconfig/jsconfig wins (parents only via `extends`). */
    nearestTsconfig(fileDir) {
        if (this.nearestCache.has(fileDir))
            return this.nearestCache.get(fileDir);
        let found = null;
        for (let d = fileDir;; d = parentDir(d)) {
            if (this.tsconfigDirs.has(d)) {
                found = this.loadTsconfig(d);
                break;
            }
            if (d === '')
                break;
        }
        this.nearestCache.set(fileDir, found);
        return found;
    }
    matchPaths(cfg, spec) {
        let best = null;
        for (const [pattern, targets] of cfg.paths) {
            const star = pattern.indexOf('*');
            if (star < 0) {
                if (pattern === spec && (!best || pattern.length > best.prefixLen)) {
                    best = { prefixLen: pattern.length, star: '', targets, pattern };
                }
                continue;
            }
            const pre = pattern.slice(0, star);
            const suf = pattern.slice(star + 1);
            if (spec.startsWith(pre) && spec.endsWith(suf) && spec.length >= pre.length + suf.length) {
                if (!best || pre.length > best.prefixLen) {
                    best = { prefixLen: pre.length, star: spec.slice(pre.length, spec.length - suf.length), targets, pattern };
                }
            }
        }
        if (!best)
            return { matched: false, hit: null, catchAll: false };
        const base = cfg.baseUrl ?? cfg.pathsDir;
        for (const t of best.targets) {
            const hit = this.probeJs(posix.join(base, t.replace('*', best.star)));
            if (hit)
                return { matched: true, hit, catchAll: best.pattern === '*' };
        }
        return { matched: true, hit: null, catchAll: best.pattern === '*' };
    }
    resolveWorkspace(spec) {
        let pkg = this.workspace.get(spec);
        let sub = '';
        if (!pkg) {
            const name = (0, regexExtract_1.npmPackageName)(spec);
            pkg = name ? this.workspace.get(name) : undefined;
            if (!pkg || !name)
                return { matched: false, hit: null };
            sub = spec.slice(name.length + 1);
        }
        const at = (p) => this.probeJs(posix.join(pkg.dir, p));
        if (!sub) {
            for (const e of pkg.entries) {
                const hit = at(e);
                if (hit)
                    return { matched: true, hit };
            }
            return { matched: true, hit: null };
        }
        const exact = pkg.exportsMap[`./${sub}`];
        for (const t of exact ?? [])
            for (const c of distToSrc(t)) {
                const hit = at(c);
                if (hit)
                    return { matched: true, hit };
            }
        for (const [k, targets] of Object.entries(pkg.exportsMap)) {
            const star = k.indexOf('*');
            if (star < 0)
                continue;
            const pre = k.slice(2, star);
            if (!sub.startsWith(pre))
                continue;
            const rest = sub.slice(pre.length);
            for (const t of targets)
                for (const c of distToSrc(t.replace('*', rest))) {
                    const hit = at(c);
                    if (hit)
                        return { matched: true, hit };
                }
        }
        return { matched: true, hit: at(sub) ?? at(`src/${sub}`) };
    }
    resolveJs(from, spec) {
        const dir = parentDir(from);
        if (spec.startsWith('.')) {
            const asset = ASSET_EXT_RE.test(spec.split('?')[0]);
            const dirOnly = spec === '.' || spec === '..' || spec.endsWith('/');
            return { local: !asset, hit: this.probeJs(posix.join(dir, spec), dirOnly), external: null };
        }
        if (spec.startsWith('/') || /^[a-z]+:/.test(spec) && !spec.startsWith('node:')) {
            return { local: false, hit: null, external: null };
        }
        const cfg = this.nearestTsconfig(dir);
        if (cfg) {
            const m = this.matchPaths(cfg, spec);
            if (m.hit)
                return { local: true, hit: m.hit, external: null };
            // A specific alias that misses is a broken local import; a catch-all `*`
            // falls back to normal package resolution like TypeScript does.
            if (m.matched && !m.catchAll)
                return { local: true, hit: null, external: null };
        }
        const ws = this.resolveWorkspace(spec);
        if (ws.matched)
            return { local: true, hit: ws.hit, external: null };
        if (cfg?.baseUrl) {
            const hit = this.probeJs(posix.join(cfg.baseUrl, spec));
            if (hit)
                return { local: true, hit, external: null };
        }
        return { local: false, hit: null, external: (0, regexExtract_1.npmPackageName)(spec) };
    }
    // ---------------------------------------------------------------- Python
    probePy(modPath) {
        const p = posix.normalize(modPath).replace(/^\.\//, '').replace(/\/$/, '');
        if (p.startsWith('..'))
            return null;
        if (p && this.files.has(`${p}.py`))
            return `${p}.py`;
        const init = p ? `${p}/__init__.py` : '__init__.py';
        return this.files.has(init) ? init : null;
    }
    isPyPackage(dir) {
        return this.files.has(dir ? `${dir}/__init__.py` : '__init__.py');
    }
    /** sys.path roots an import from `fileDir` would see (deepest first). */
    pyRoots(fileDir) {
        const roots = [];
        let d = fileDir;
        while (d && this.isPyPackage(d))
            d = parentDir(d);
        roots.push(d);
        if (fileDir !== d)
            roots.push(fileDir);
        for (const extra of ['', 'src', 'lib'])
            if (!roots.includes(extra))
                roots.push(extra);
        return roots;
    }
    resolvePy(from, spec, names) {
        const dir = parentDir(from);
        const tryAt = (base) => {
            const subs = (names ?? [])
                .map((n) => this.probePy(posix.join(base, n)))
                .filter((x) => !!x);
            if (subs.length)
                return subs;
            const pkg = this.probePy(base);
            return pkg ? [pkg] : [];
        };
        if (spec.startsWith('.')) {
            const dots = /^\.+/.exec(spec)[0].length;
            let base = dir;
            for (let i = 1; i < dots; i++)
                base = parentDir(base);
            const rest = spec.slice(dots).replace(/\./g, '/');
            return { local: true, hits: tryAt(rest ? posix.join(base, rest) : base), external: null };
        }
        const modPath = spec.replace(/\./g, '/');
        const top = spec.split('.')[0];
        let local = false;
        for (const r of this.pyRoots(dir)) {
            const hits = tryAt(r ? posix.join(r, modPath) : modPath);
            if (hits.length)
                return { local: true, hits, external: null };
            const topPath = r ? `${r}/${top}` : top;
            if (this.dirs.has(topPath) || this.files.has(`${topPath}.py`))
                local = true;
        }
        return { local, hits: [], external: local ? null : (0, regexExtract_1.pythonTopModule)(spec) };
    }
    // ---------------------------------------------------------------- Go
    resolveGo(spec) {
        for (const m of this.goModules) {
            if (spec !== m.module && !spec.startsWith(`${m.module}/`))
                continue;
            const sub = spec.slice(m.module.length + 1);
            const dir = posix.join(m.dir || '.', sub || '.').replace(/^\.\/?/, '').replace(/\/$/, '');
            const pkgFiles = (this.dirFiles.get(dir || '.') ?? []).filter((f) => f.endsWith('.go') && !f.endsWith('_test.go'));
            if (pkgFiles.length === 0)
                return { local: true, hit: null, external: null };
            const lastSeg = posix.basename(dir || m.module);
            const preferred = pkgFiles.find((f) => posix.basename(f) === `${lastSeg}.go`) ??
                pkgFiles.find((f) => posix.basename(f) !== 'doc.go') ??
                pkgFiles[0];
            return { local: true, hit: preferred, external: null };
        }
        return { local: false, hit: null, external: (0, regexExtract_1.goModuleKey)(spec) };
    }
    // ---------------------------------------------------------------- Dart
    resolveDart(from, spec) {
        if (spec.startsWith('package:')) {
            const rest = spec.slice('package:'.length);
            const name = rest.split('/')[0];
            const dir = this.dartPackages.get(name);
            if (dir === undefined)
                return { local: false, hit: null, external: (0, regexExtract_1.dartDependencyKey)(spec) };
            const target = posix.join(dir, 'lib', rest.slice(name.length + 1));
            return { local: true, hit: this.files.has(target) ? target : null, external: null };
        }
        if (/^[a-z]+:/.test(spec))
            return { local: false, hit: null, external: (0, regexExtract_1.dartDependencyKey)(spec) };
        const target = posix.normalize(posix.join(posix.dirname(from), spec));
        return { local: true, hit: this.files.has(target) ? target : null, external: null };
    }
}
/**
 * Resolve every import to a project file where possible.
 * Returns per-file resolution plus project-wide accuracy stats.
 */
function mapDependencies(fileContexts, projectRoot, manifests = []) {
    const root = path.resolve(projectRoot);
    const resolver = new ProjectResolver(root, fileContexts.map((f) => f.filePath), manifests);
    const map = new Map();
    const stats = { local: 0, resolved: 0 };
    for (const ctx of fileContexts) {
        const records = [];
        const resolved = new Set();
        const runtime = new Set();
        const externals = new Set();
        const source = ctx.importRecords && ctx.importRecords.length > 0
            ? ctx.importRecords
            : ctx.imports.map((s) => ({ specifier: s, resolvedPath: null, isDynamic: false }));
        for (const rec of source) {
            let local = false;
            let hits = [];
            let external = null;
            switch (ctx.language) {
                case 'Python': {
                    const r = resolver.resolvePy(ctx.filePath, rec.specifier, rec.names);
                    local = r.local;
                    hits = r.hits;
                    external = r.external;
                    break;
                }
                case 'Go': {
                    const r = resolver.resolveGo(rec.specifier);
                    local = r.local;
                    hits = r.hit ? [r.hit] : [];
                    external = r.external;
                    break;
                }
                case 'Dart': {
                    const r = resolver.resolveDart(ctx.filePath, rec.specifier);
                    local = r.local;
                    hits = r.hit ? [r.hit] : [];
                    external = r.external;
                    break;
                }
                default: {
                    const r = resolver.resolveJs(ctx.filePath, rec.specifier);
                    local = r.local;
                    hits = r.hit ? [r.hit] : [];
                    external = r.external;
                }
            }
            hits = hits.filter((h) => h !== ctx.filePath);
            if (local) {
                stats.local++;
                if (hits.length)
                    stats.resolved++;
            }
            for (const h of hits) {
                resolved.add(h);
                if (!rec.isTypeOnly)
                    runtime.add(h);
            }
            if (external)
                externals.add(external);
            records.push({ ...rec, resolvedPath: hits[0] ?? null });
        }
        map.set(ctx.filePath, {
            resolved: [...resolved],
            runtime: [...runtime],
            externals: [...externals],
            importRecords: records,
        });
    }
    return { map, stats };
}
//# sourceMappingURL=dependencyMapper.js.map