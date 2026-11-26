import { describe, it, expect } from 'vitest';
import { extractTsJsTree, treeSitterAvailable } from './treeSitterExtract';

const run = treeSitterAvailable() ? describe : describe.skip;

run('extractTsJsTree', () => {
  it('handles ES modules: type-only imports, re-exports, defaults, classes', () => {
    const e = extractTsJsTree(
      `
import type { User } from './types';
import { db } from '@/lib/db';
// import gone from 'gone';
export { a as renamed, b } from './util';
export * as ns from './ns';
export const handler = async (req: Request): Promise<Response> => new Response();
export default class Store extends Base {
  get(id: string) { return db.find(id); }
  #secret() {}
  static create = () => new Store();
}
export interface Options { x: number }
const big = \`template with import x from 'fake'\`;
`,
      'ts'
    )!;
    expect(e.imports).toEqual(['./types', '@/lib/db', './util', './ns']);
    expect(e.importDetails.find((d) => d.specifier === './types')?.isTypeOnly).toBe(true);
    expect(e.exports).toEqual(['renamed', 'b', 'ns', 'handler', 'Store', 'Options']);
    expect(e.functions).toEqual(['handler', 'Store.get', 'Store.#secret', 'Store.create']);
    expect(e.dependencies).toEqual([]);
  });

  it('handles CommonJS, require() and dynamic import()', () => {
    const e = extractTsJsTree(
      `
const fs = require('fs');
async function load() { return import('./lazy'); }
module.exports = { load, VERSION: 1 };
exports.extra = function () {};
`,
      'js'
    )!;
    expect(e.imports).toEqual(['fs', './lazy']);
    expect(e.importDetails.find((d) => d.specifier === './lazy')?.isDynamic).toBe(true);
    expect(e.exports).toEqual(expect.arrayContaining(['load', 'VERSION', 'extra']));
    expect(e.functions).toEqual(expect.arrayContaining(['load', 'extra']));
  });

  it('detects JSX components and parses files over 32 KB', () => {
    const big = `export function Big() { return <div>{${'1 + '.repeat(12000)}1}</div>; }`;
    const e = extractTsJsTree(big, 'tsx')!;
    expect(big.length).toBeGreaterThan(32 * 1024);
    expect(e.exports).toEqual(['Big']);
    expect(e.hints).toContain('jsx');
  });
});
