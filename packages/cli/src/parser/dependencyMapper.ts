import type { FileContext, ImportRecord } from '@codecontext/core';
import * as fs from 'fs';
import * as path from 'path';
import { stripComments } from './sourceText';
import { dartDependencyKey, goModuleKey, npmPackageName, pythonTopModule } from './regexExtract';

const posix = path.posix;

export interface ResolvedForFile {
  /** Project files this file imports (runtime + type-only) */
  resolved: string[];
  /** Subset of `resolved` that exists at runtime (no `import type`) */
  runtime: string[];
  /** External packages / modules */
  externals: string[];
  importRecords: ImportRecord[];
}

export type DependencyMap = Map<string, ResolvedForFile>;

export interface ResolveStats {
  /** Imports that point inside the project */
  local: number;
  /** …of which resolved to a scanned file */
  resolved: number;
}

const JS_EXTS = ['.ts', '.tsx', '.d.ts', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts'];
const JS_SWAP: Record<string, string[]> = {
  '.js': ['.ts', '.tsx'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts'],
};
const SOURCE_EXT_RE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|py|go|dart)$/;
/** Relative imports of non-code assets — not counted as unresolved local imports. */
const ASSET_EXT_RE =
  /\.(css|scss|sass|less|styl|pcss|json|json5|svg|png|jpe?g|gif|webp|avif|ico|bmp|woff2?|ttf|otf|eot|mp[34]|webm|wav|ogg|md|mdx|html?|txt|ya?ml|toml|wasm|graphql|gql|glsl|vert|frag|csv|node)$/i;

/** Parent directory as a relative POSIX path ('' for the project root). */
function parentDir(p: string): string {
  const d = posix.dirname(p);
  return d === '.' ? '' : d;
}

function readJsonc(absPath: string): Record<string, unknown> | null {
  try {
    const text = stripComments(fs.readFileSync(absPath, 'utf-8'), 'js').replace(/,(\s*[}\]])/g, '$1');
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

interface PathsConfig {
  /** Effective baseUrl (relative POSIX), if any config in the extends chain sets one */
  baseUrl: string | null;
  /** Directory of the config that declared `paths` (used when there's no baseUrl) */
  pathsDir: string;
  paths: [string, string[]][];
}

interface WorkspacePackage {
  name: string;
  dir: string;
  entries: string[];
  exportsMap: Record<string, string[]>;
}

function collectStrings(v: unknown, out: string[]): void {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => collectStrings(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => collectStrings(x, out));
}

/** dist/index.js → [dist/index.js, src/index] so workspace imports land on source. */
function distToSrc(p: string): string[] {
  const clean = p.replace(/^\.\//, '');
  const noExt = clean.replace(/\.(d\.ts|[cm]?[jt]sx?)$/, '');
  const out = [clean, noExt];
  const m = /^(dist|build|lib|out|esm|cjs)\/(.*)$/.exec(noExt);
  if (m) out.push(`src/${m[2]}`, `src/${m[2].replace(/^(esm|cjs)\//, '')}`);
  return out;
}

class ProjectResolver {
  private readonly files: Set<string>;
  private readonly dirFiles = new Map<string, string[]>();
  private readonly dirs = new Set<string>();
  private readonly tsconfigDirs = new Set<string>();
  private readonly tsconfigCache = new Map<string, PathsConfig | null>();
  private readonly nearestCache = new Map<string, PathsConfig | null>();
  private readonly workspace = new Map<string, WorkspacePackage>();
  private readonly goModules: { module: string; dir: string }[] = [];
  private readonly dartPackages = new Map<string, string>();

  constructor(
    private readonly root: string,
    files: string[],
    manifests: string[]
  ) {
    this.files = new Set(files);
    for (const f of files) {
      const d = posix.dirname(f);
      const list = this.dirFiles.get(d) ?? [];
      list.push(f);
      this.dirFiles.set(d, list);
      for (let x = d; x !== '.' && !this.dirs.has(x); x = posix.dirname(x)) this.dirs.add(x);
    }
    for (const m of manifests) {
      const dir = posix.dirname(m) === '.' ? '' : posix.dirname(m);
      const base = posix.basename(m);
      if (base === 'tsconfig.json' || base === 'jsconfig.json') this.tsconfigDirs.add(dir);
      else if (base === 'package.json') this.addWorkspacePackage(m, dir);
      else if (base === 'go.mod') this.addGoModule(m, dir);
      else if (base === 'pubspec.yaml') this.addDartPackage(m, dir);
    }
    this.goModules.sort((a, b) => b.module.length - a.module.length);
  }

  private abs(rel: string): string {
    return path.join(this.root, rel);
  }

  private addWorkspacePackage(manifest: string, dir: string): void {
    const pkg = readJsonc(this.abs(manifest));
    const name = typeof pkg?.name === 'string' ? pkg.name : null;
    if (!pkg || !name) return;
    const entries: string[] = [];
    for (const key of ['source', 'module', 'main', 'types', 'typings']) {
      if (typeof pkg[key] === 'string') entries.push(...distToSrc(pkg[key] as string));
    }
    const exportsMap: Record<string, string[]> = {};
    const ex = pkg.exports;
    if (typeof ex === 'string' || Array.isArray(ex)) {
      exportsMap['.'] = [];
      collectStrings(ex, exportsMap['.']);
    } else if (ex && typeof ex === 'object') {
      const keys = Object.keys(ex);
      if (keys.some((k) => k.startsWith('.'))) {
        for (const k of keys) {
          exportsMap[k] = [];
          collectStrings((ex as Record<string, unknown>)[k], exportsMap[k]);
        }
      } else {
        exportsMap['.'] = [];
        collectStrings(ex, exportsMap['.']);
      }
    }
    for (const t of exportsMap['.'] ?? []) entries.push(...distToSrc(t));
    entries.push('src/index', 'index', 'lib/index');
    this.workspace.set(name, { name, dir, entries, exportsMap });
  }

  private addGoModule(manifest: string, dir: string): void {
    try {
      const m = /^module\s+(\S+)/m.exec(fs.readFileSync(this.abs(manifest), 'utf-8'));
      if (m) this.goModules.push({ module: m[1], dir });
    } catch {
      /* unreadable */
    }
  }

  private addDartPackage(manifest: string, dir: string): void {
    try {
      const m = /^name:\s*([\w]+)/m.exec(fs.readFileSync(this.abs(manifest), 'utf-8'));
      if (m) this.dartPackages.set(m[1], dir);
    } catch {
      /* unreadable */
    }
  }

  // ---------------------------------------------------------------- JS / TS

  /** `dirOnly`: specifier names a directory (`.`, `..`, `./x/`) — only index files count. */
  private probeJs(base: string, dirOnly = false): string | null {
    const n = posix.normalize(base).replace(/^\.\//, '');
    if (n.startsWith('..')) return null;
    const b = n === '.' ? '' : n.replace(/\/$/, '');
    if (dirOnly) {
      const index = b ? `${b}/index` : 'index';
      for (const e of JS_EXTS) if (this.files.has(index + e)) return index + e;
      return null;
    }
    if (this.files.has(b) && SOURCE_EXT_RE.test(b)) return b;
    const ext = posix.extname(b);
    for (const swap of JS_SWAP[ext] ?? []) {
      const c = b.slice(0, -ext.length) + swap;
      if (this.files.has(c)) return c;
    }
    if (b) for (const e of JS_EXTS) if (this.files.has(b + e)) return b + e;
    const index = b ? `${b}/index` : 'index';
    for (const e of JS_EXTS) if (this.files.has(index + e)) return index + e;
    return null;
  }

  private loadTsconfig(dir: string): PathsConfig | null {
    if (this.tsconfigCache.has(dir)) return this.tsconfigCache.get(dir)!;
    let result: PathsConfig | null = null;
    for (const name of ['tsconfig.json', 'jsconfig.json']) {
      const file = path.join(this.root, dir, name);
      if (!fs.existsSync(file)) continue;
      result = this.readTsconfigFile(file, new Set());
      if (result) break;
    }
    this.tsconfigCache.set(dir, result);
    return result;
  }

  private readTsconfigFile(absFile: string, seen: Set<string>): PathsConfig | null {
    seen.add(absFile);
    const json = readJsonc(absFile);
    if (!json) return null;
    const cfgDir = posix.normalize(path.relative(this.root, path.dirname(absFile)).split(path.sep).join('/'));
    const rel = cfgDir === '.' ? '' : cfgDir;

    let inherited: PathsConfig | null = null;
    const ext = json.extends;
    for (const e of Array.isArray(ext) ? ext : ext ? [ext] : []) {
      if (typeof e !== 'string') continue;
      let target: string | null = null;
      if (e.startsWith('.')) {
        target = path.resolve(path.dirname(absFile), e);
        if (!target.endsWith('.json')) target += '.json';
      } else {
        try {
          target = require.resolve(e, { paths: [path.dirname(absFile)] });
        } catch {
          target = null;
        }
      }
      if (target && fs.existsSync(target) && !seen.has(target)) {
        inherited = this.readTsconfigFile(target, seen) ?? inherited;
      }
    }

    const co = (json.compilerOptions ?? {}) as { baseUrl?: string; paths?: Record<string, string[]> };
    const baseUrl =
      typeof co.baseUrl === 'string' ? posix.normalize(posix.join(rel, co.baseUrl)) : inherited?.baseUrl ?? null;
    // TS: `paths` are relative to the effective baseUrl when one is set (even if a
    // child config sets it), otherwise to the config file that declares them.
    if (co.paths && typeof co.paths === 'object') {
      return {
        baseUrl,
        pathsDir: rel,
        paths: Object.entries(co.paths).filter(([, v]) => Array.isArray(v)),
      };
    }
    if (inherited) return { ...inherited, baseUrl };
    return baseUrl ? { baseUrl, pathsDir: rel, paths: [] } : null;
  }

  /** Like TypeScript: the closest tsconfig/jsconfig wins (parents only via `extends`). */
  private nearestTsconfig(fileDir: string): PathsConfig | null {
    if (this.nearestCache.has(fileDir)) return this.nearestCache.get(fileDir)!;
    let found: PathsConfig | null = null;
    for (let d = fileDir; ; d = parentDir(d)) {
      if (this.tsconfigDirs.has(d)) {
        found = this.loadTsconfig(d);
        break;
      }
      if (d === '') break;
    }
    this.nearestCache.set(fileDir, found);
    return found;
  }

  private matchPaths(
    cfg: PathsConfig,
    spec: string
  ): { matched: boolean; hit: string | null; catchAll: boolean } {
    let best: { prefixLen: number; star: string; targets: string[]; pattern: string } | null = null;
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
    if (!best) return { matched: false, hit: null, catchAll: false };
    const base = cfg.baseUrl ?? cfg.pathsDir;
    for (const t of best.targets) {
      const hit = this.probeJs(posix.join(base, t.replace('*', best.star)));
      if (hit) return { matched: true, hit, catchAll: best.pattern === '*' };
    }
    return { matched: true, hit: null, catchAll: best.pattern === '*' };
  }

  private resolveWorkspace(spec: string): { matched: boolean; hit: string | null } {
    let pkg: WorkspacePackage | undefined = this.workspace.get(spec);
    let sub = '';
    if (!pkg) {
      const name = npmPackageName(spec);
      pkg = name ? this.workspace.get(name) : undefined;
      if (!pkg || !name) return { matched: false, hit: null };
      sub = spec.slice(name.length + 1);
    }
    const at = (p: string) => this.probeJs(posix.join(pkg!.dir, p));
    if (!sub) {
      for (const e of pkg.entries) {
        const hit = at(e);
        if (hit) return { matched: true, hit };
      }
      return { matched: true, hit: null };
    }
    const exact = pkg.exportsMap[`./${sub}`];
    for (const t of exact ?? []) for (const c of distToSrc(t)) {
      const hit = at(c);
      if (hit) return { matched: true, hit };
    }
    for (const [k, targets] of Object.entries(pkg.exportsMap)) {
      const star = k.indexOf('*');
      if (star < 0) continue;
      const pre = k.slice(2, star);
      if (!sub.startsWith(pre)) continue;
      const rest = sub.slice(pre.length);
      for (const t of targets) for (const c of distToSrc(t.replace('*', rest))) {
        const hit = at(c);
        if (hit) return { matched: true, hit };
      }
    }
    return { matched: true, hit: at(sub) ?? at(`src/${sub}`) };
  }

  resolveJs(from: string, spec: string): { local: boolean; hit: string | null; external: string | null } {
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
      if (m.hit) return { local: true, hit: m.hit, external: null };
      // A specific alias that misses is a broken local import; a catch-all `*`
      // falls back to normal package resolution like TypeScript does.
      if (m.matched && !m.catchAll) return { local: true, hit: null, external: null };
    }
    const ws = this.resolveWorkspace(spec);
    if (ws.matched) return { local: true, hit: ws.hit, external: null };
    if (cfg?.baseUrl) {
      const hit = this.probeJs(posix.join(cfg.baseUrl, spec));
      if (hit) return { local: true, hit, external: null };
    }
    return { local: false, hit: null, external: npmPackageName(spec) };
  }

  // ---------------------------------------------------------------- Python

  private probePy(modPath: string): string | null {
    const p = posix.normalize(modPath).replace(/^\.\//, '').replace(/\/$/, '');
    if (p.startsWith('..')) return null;
    if (p && this.files.has(`${p}.py`)) return `${p}.py`;
    const init = p ? `${p}/__init__.py` : '__init__.py';
    return this.files.has(init) ? init : null;
  }

  private isPyPackage(dir: string): boolean {
    return this.files.has(dir ? `${dir}/__init__.py` : '__init__.py');
  }

  /** sys.path roots an import from `fileDir` would see (deepest first). */
  private pyRoots(fileDir: string): string[] {
    const roots: string[] = [];
    let d = fileDir;
    while (d && this.isPyPackage(d)) d = parentDir(d);
    roots.push(d);
    if (fileDir !== d) roots.push(fileDir);
    for (const extra of ['', 'src', 'lib']) if (!roots.includes(extra)) roots.push(extra);
    return roots;
  }

  resolvePy(from: string, spec: string, names?: string[]): { local: boolean; hits: string[]; external: string | null } {
    const dir = parentDir(from);
    const tryAt = (base: string): string[] => {
      const subs = (names ?? [])
        .map((n) => this.probePy(posix.join(base, n)))
        .filter((x): x is string => !!x);
      if (subs.length) return subs;
      const pkg = this.probePy(base);
      return pkg ? [pkg] : [];
    };

    if (spec.startsWith('.')) {
      const dots = /^\.+/.exec(spec)![0].length;
      let base = dir;
      for (let i = 1; i < dots; i++) base = parentDir(base);
      const rest = spec.slice(dots).replace(/\./g, '/');
      return { local: true, hits: tryAt(rest ? posix.join(base, rest) : base), external: null };
    }

    const modPath = spec.replace(/\./g, '/');
    const top = spec.split('.')[0];
    let local = false;
    for (const r of this.pyRoots(dir)) {
      const hits = tryAt(r ? posix.join(r, modPath) : modPath);
      if (hits.length) return { local: true, hits, external: null };
      const topPath = r ? `${r}/${top}` : top;
      if (this.dirs.has(topPath) || this.files.has(`${topPath}.py`)) local = true;
    }
    return { local, hits: [], external: local ? null : pythonTopModule(spec) };
  }

  // ---------------------------------------------------------------- Go

  resolveGo(spec: string): { local: boolean; hit: string | null; external: string | null } {
    for (const m of this.goModules) {
      if (spec !== m.module && !spec.startsWith(`${m.module}/`)) continue;
      const sub = spec.slice(m.module.length + 1);
      const dir = posix.join(m.dir || '.', sub || '.').replace(/^\.\/?/, '').replace(/\/$/, '');
      const pkgFiles = (this.dirFiles.get(dir || '.') ?? []).filter(
        (f) => f.endsWith('.go') && !f.endsWith('_test.go')
      );
      if (pkgFiles.length === 0) return { local: true, hit: null, external: null };
      const lastSeg = posix.basename(dir || m.module);
      const preferred =
        pkgFiles.find((f) => posix.basename(f) === `${lastSeg}.go`) ??
        pkgFiles.find((f) => posix.basename(f) !== 'doc.go') ??
        pkgFiles[0];
      return { local: true, hit: preferred, external: null };
    }
    return { local: false, hit: null, external: goModuleKey(spec) };
  }

  // ---------------------------------------------------------------- Dart

  resolveDart(from: string, spec: string): { local: boolean; hit: string | null; external: string | null } {
    if (spec.startsWith('package:')) {
      const rest = spec.slice('package:'.length);
      const name = rest.split('/')[0];
      const dir = this.dartPackages.get(name);
      if (dir === undefined) return { local: false, hit: null, external: dartDependencyKey(spec) };
      const target = posix.join(dir, 'lib', rest.slice(name.length + 1));
      return { local: true, hit: this.files.has(target) ? target : null, external: null };
    }
    if (/^[a-z]+:/.test(spec)) return { local: false, hit: null, external: dartDependencyKey(spec) };
    const target = posix.normalize(posix.join(posix.dirname(from), spec));
    return { local: true, hit: this.files.has(target) ? target : null, external: null };
  }
}

/**
 * Resolve every import to a project file where possible.
 * Returns per-file resolution plus project-wide accuracy stats.
 */
export function mapDependencies(
  fileContexts: FileContext[],
  projectRoot: string,
  manifests: string[] = []
): { map: DependencyMap; stats: ResolveStats } {
  const root = path.resolve(projectRoot);
  const resolver = new ProjectResolver(
    root,
    fileContexts.map((f) => f.filePath),
    manifests
  );
  const map: DependencyMap = new Map();
  const stats: ResolveStats = { local: 0, resolved: 0 };

  for (const ctx of fileContexts) {
    const records: ImportRecord[] = [];
    const resolved = new Set<string>();
    const runtime = new Set<string>();
    const externals = new Set<string>();

    const source: ImportRecord[] =
      ctx.importRecords && ctx.importRecords.length > 0
        ? ctx.importRecords
        : ctx.imports.map((s) => ({ specifier: s, resolvedPath: null, isDynamic: false }));

    for (const rec of source) {
      let local = false;
      let hits: string[] = [];
      let external: string | null = null;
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
        if (hits.length) stats.resolved++;
      }
      for (const h of hits) {
        resolved.add(h);
        if (!rec.isTypeOnly) runtime.add(h);
      }
      if (external) externals.add(external);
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
