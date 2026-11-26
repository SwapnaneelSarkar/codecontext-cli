import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync, execSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { ProjectIndex } from '@codecontext/core';

const cliRoot = path.resolve(__dirname, '../..');
const repoRoot = path.resolve(cliRoot, '../..');
const cliEntry = path.join(cliRoot, 'dist/index.js');
const fixture = path.join(cliRoot, 'fixtures/minimal');

let work: string;

function cli(...args: string[]): string {
  return execFileSync('node', [cliEntry, ...args], {
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, CI: '1', NO_COLOR: '1' },
  });
}

function readIndex(): ProjectIndex {
  return JSON.parse(fs.readFileSync(path.join(work, '.ai-context', 'index.json'), 'utf-8')) as ProjectIndex;
}

describe('codecontext generate (fixture)', () => {
  beforeAll(() => {
    execSync('npx tsc -p packages/core/tsconfig.json', { cwd: repoRoot, stdio: 'pipe' });
    execSync('npx tsc -p packages/cli/tsconfig.json', { cwd: repoRoot, stdio: 'pipe' });
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-fixture-'));
    fs.cpSync(path.join(fixture, 'src'), path.join(work, 'src'), { recursive: true });
  });

  afterAll(() => {
    fs.rmSync(work, { recursive: true, force: true });
  });

  it('dry run reports a plan and writes nothing', () => {
    cli('generate', '--dry-run', '--dir', work);
    expect(fs.existsSync(path.join(work, '.ai-context'))).toBe(false);
  });

  it('writes .ai-context with resolved imports and stats', () => {
    cli('generate', '--skip-llm', '--dir', work);
    const idx = readIndex();
    expect(idx.totalFiles).toBe(2);
    expect(idx.parserVersion).toBeTruthy();
    expect(idx.stats).toMatchObject({ localImports: 1, resolvedImports: 1 });
    const foo = idx.files.find((f) => f.filePath === 'src/foo.ts')!;
    expect(foo.importRecords).toEqual([{ specifier: './bar', resolvedPath: 'src/bar.ts', isDynamic: false }]);
    expect(foo.exports).toEqual(['foo']);
    expect(foo.summary).toMatch(/foo/);
    const bar = idx.files.find((f) => f.filePath === 'src/bar.ts')!;
    expect(bar.summary).toMatch(/Imported by 1 file/);
    // Graph nodes no longer duplicate the full FileContext.
    expect(idx.graph.nodes.every((n) => !n.metadata.file)).toBe(true);
    expect(idx.graph.edges.filter((e) => e.relation === 'imports')).toHaveLength(1);
    for (const f of ['CONTEXT.md', 'CLAUDE.md', 'graph.json', 'manifest.json', 'cache/parse.json']) {
      expect(fs.existsSync(path.join(work, '.ai-context', f))).toBe(true);
    }
  });

  it('reuses unchanged parses and drops entries for deleted files', () => {
    fs.writeFileSync(path.join(work, 'src', 'baz.ts'), 'export const baz = 1;\n');
    cli('update', '--skip-llm', '--dir', work);
    expect(fs.readdirSync(path.join(work, '.ai-context', 'files'))).toHaveLength(3);

    fs.rmSync(path.join(work, 'src', 'baz.ts'));
    const out = execFileSync('node', [cliEntry, 'update', '--skip-llm', '--dir', work], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, CI: '1', NO_COLOR: '1' },
    });
    expect(out).toBe('');
    expect(fs.readdirSync(path.join(work, '.ai-context', 'files'))).toHaveLength(2);
    expect(readIndex().totalFiles).toBe(2);
  });

  it('query --json returns ranked files', () => {
    const results = JSON.parse(cli('query', 'bar', '--json', '--dir', work)) as { filePath: string }[];
    expect(results[0].filePath).toBe('src/bar.ts');
  });

  it('stats --json reports resolution coverage', () => {
    const stats = JSON.parse(cli('stats', '--json', '--dir', work)) as { imports: { local: number; resolved: number } };
    expect(stats.imports).toEqual({ local: 1, resolved: 1 });
  });
});
