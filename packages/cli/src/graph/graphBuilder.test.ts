import { describe, it, expect } from 'vitest';
import { detectCycles } from './graphBuilder';

describe('detectCycles', () => {
  it('reports each cycle once as a path', () => {
    const adj = new Map<string, string[]>([
      ['a.ts', ['b.ts']],
      ['b.ts', ['c.ts']],
      ['c.ts', ['a.ts']],
      ['d.ts', ['a.ts']],
      ['e.ts', ['e.ts']],
    ]);
    expect(detectCycles(adj)).toEqual(['Import cycle: e.ts → e.ts', 'Import cycle: a.ts → b.ts → c.ts → a.ts']);
  });

  it('handles deep chains without recursion limits', () => {
    const adj = new Map<string, string[]>();
    for (let i = 0; i < 50_000; i++) adj.set(`f${i}`, [`f${i + 1}`]);
    adj.set('f50000', ['f0']);
    const [w] = detectCycles(adj);
    expect(w).toMatch(/^Import cycle: f0 → f1 → /);
  });

  it('returns nothing for a DAG', () => {
    expect(detectCycles(new Map([['a', ['b']], ['b', []]]))).toEqual([]);
  });
});
