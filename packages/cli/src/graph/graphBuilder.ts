import {
  FileContext,
  ProjectGraph,
  GraphNode,
  GraphEdge,
  generateId,
} from '@codecontext/core';
import type { DependencyMap } from '../parser/dependencyMapper';

const MAX_CYCLE_WARNINGS = 64;

/** Strongly connected components (iterative Tarjan — no recursion limit). */
function stronglyConnected(adj: Map<string, string[]>): string[][] {
  let index = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const out: string[][] = [];

  for (const start of adj.keys()) {
    if (idx.has(start)) continue;
    const work: [string, number][] = [[start, 0]];
    while (work.length) {
      const frame = work[work.length - 1];
      const [v, i] = frame;
      if (i === 0) {
        idx.set(v, index);
        low.set(v, index);
        index++;
        stack.push(v);
        onStack.add(v);
      }
      const succ = adj.get(v) ?? [];
      if (i < succ.length) {
        frame[1]++;
        const w = succ[i];
        if (!idx.has(w)) work.push([w, 0]);
        else if (onStack.has(w)) low.set(v, Math.min(low.get(v)!, idx.get(w)!));
        continue;
      }
      work.pop();
      if (work.length) {
        const parent = work[work.length - 1][0];
        low.set(parent, Math.min(low.get(parent)!, low.get(v)!));
      }
      if (low.get(v) === idx.get(v)) {
        const comp: string[] = [];
        let w: string;
        do {
          w = stack.pop()!;
          onStack.delete(w);
          comp.push(w);
        } while (w !== v);
        out.push(comp);
      }
    }
  }
  return out;
}

/** Shortest cycle through `start` inside one component (BFS). */
function cycleThrough(start: string, members: Set<string>, adj: Map<string, string[]>): string[] {
  const prev = new Map<string, string>();
  const queue = [start];
  for (let q = 0; q < queue.length; q++) {
    const u = queue[q];
    for (const v of adj.get(u) ?? []) {
      if (!members.has(v)) continue;
      if (v === start) {
        const back = [u];
        while (back[back.length - 1] !== start) back.push(prev.get(back[back.length - 1])!);
        return [...back.reverse(), start];
      }
      if (!prev.has(v) && v !== start) {
        prev.set(v, u);
        queue.push(v);
      }
    }
  }
  return [start, start];
}

/**
 * Runtime import cycles (type-only imports excluded), shortest path per cycle.
 */
export function detectCycles(adj: Map<string, string[]>): string[] {
  const warnings: string[] = [];
  const comps = stronglyConnected(adj)
    .filter((c) => c.length > 1 || (adj.get(c[0]) ?? []).includes(c[0]))
    .sort((a, b) => a.length - b.length);
  for (const comp of comps) {
    if (warnings.length >= MAX_CYCLE_WARNINGS) break;
    const members = new Set(comp);
    const start = [...comp].sort()[0];
    const cycle = cycleThrough(start, members, adj);
    const extra = comp.length > cycle.length - 1 ? ` (${comp.length} files entangled)` : '';
    const shown =
      cycle.length > 12 ? [...cycle.slice(0, 8), `… ${cycle.length - 10} more`, ...cycle.slice(-2)] : cycle;
    warnings.push(`Import cycle: ${shown.join(' → ')}${extra}`);
  }
  return warnings;
}

function moduleLabelForPath(filePath: string): string | null {
  const norm = filePath.replace(/\\/g, '/');
  const srcIdx = norm.indexOf('/src/');
  if (srcIdx >= 0) {
    const rest = norm.slice(srcIdx + 5);
    const seg = rest.split('/')[0];
    return seg && !seg.includes('.') ? seg : null;
  }
  const pkg = norm.match(/^packages\/([^/]+)/);
  if (pkg) return pkg[1];
  return null;
}

/**
 * Build dependency graph from file contexts and resolved import map.
 */
export async function buildDependencyGraph(
  fileContexts: FileContext[],
  dependencyMap: DependencyMap
): Promise<ProjectGraph> {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const now = new Date().toISOString();
  const idOf = new Map<string, string>();

  for (const context of fileContexts) {
    const id = generateId(context.filePath);
    idOf.set(context.filePath, id);
    nodes.push({
      id,
      type: 'file',
      label: context.filePath,
      filePath: context.filePath,
      metadata: { language: context.language },
    });
  }

  const adj = new Map<string, string[]>();
  for (const context of fileContexts) {
    const resolved = dependencyMap.get(context.filePath);
    adj.set(context.filePath, resolved?.runtime ?? []);
    if (!resolved) continue;
    const fromId = idOf.get(context.filePath)!;
    for (const target of resolved.resolved) {
      const toId = idOf.get(target);
      if (!toId) continue;
      edges.push({ source: fromId, target: toId, relation: 'imports' });
    }
  }

  const moduleClusters = new Map<string, string[]>();
  for (const c of fileContexts) {
    const ml = moduleLabelForPath(c.filePath);
    if (!ml) continue;
    const arr = moduleClusters.get(ml) ?? [];
    arr.push(idOf.get(c.filePath)!);
    moduleClusters.set(ml, arr);
  }

  for (const [name, ids] of moduleClusters) {
    if (ids.length < 2) continue;
    nodes.push({
      id: `module_${generateId(name)}`,
      type: 'module',
      label: name,
      metadata: { moduleName: name, childFileIds: ids },
    });
  }

  const dbIds = new Set<string>();
  const apiIds = new Set<string>();
  for (const c of fileContexts) {
    const from = idOf.get(c.filePath)!;
    for (const d of c.dbAccess) {
      const id = `db_${generateId(d)}`;
      if (!dbIds.has(id)) {
        dbIds.add(id);
        nodes.push({ id, type: 'db', label: d, metadata: { dbHint: d } });
      }
      edges.push({ source: from, target: id, relation: 'reads_from' });
    }
    for (const a of c.apiUsage) {
      const id = `api_${generateId(a)}`;
      if (!apiIds.has(id)) {
        apiIds.add(id);
        nodes.push({ id, type: 'api', label: a, metadata: { apiPath: a } });
      }
      edges.push({ source: from, target: id, relation: 'calls' });
    }
  }

  return {
    version: '1',
    generatedAt: now,
    nodes,
    edges,
    circularDependencyWarnings: detectCycles(adj),
  };
}
