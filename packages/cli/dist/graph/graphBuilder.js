"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.detectCycles = detectCycles;
exports.buildDependencyGraph = buildDependencyGraph;
const core_1 = require("@codecontext/core");
const MAX_CYCLE_WARNINGS = 64;
/** Strongly connected components (iterative Tarjan — no recursion limit). */
function stronglyConnected(adj) {
    let index = 0;
    const idx = new Map();
    const low = new Map();
    const onStack = new Set();
    const stack = [];
    const out = [];
    for (const start of adj.keys()) {
        if (idx.has(start))
            continue;
        const work = [[start, 0]];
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
                if (!idx.has(w))
                    work.push([w, 0]);
                else if (onStack.has(w))
                    low.set(v, Math.min(low.get(v), idx.get(w)));
                continue;
            }
            work.pop();
            if (work.length) {
                const parent = work[work.length - 1][0];
                low.set(parent, Math.min(low.get(parent), low.get(v)));
            }
            if (low.get(v) === idx.get(v)) {
                const comp = [];
                let w;
                do {
                    w = stack.pop();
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
function cycleThrough(start, members, adj) {
    const prev = new Map();
    const queue = [start];
    for (let q = 0; q < queue.length; q++) {
        const u = queue[q];
        for (const v of adj.get(u) ?? []) {
            if (!members.has(v))
                continue;
            if (v === start) {
                const back = [u];
                while (back[back.length - 1] !== start)
                    back.push(prev.get(back[back.length - 1]));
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
function detectCycles(adj) {
    const warnings = [];
    const comps = stronglyConnected(adj)
        .filter((c) => c.length > 1 || (adj.get(c[0]) ?? []).includes(c[0]))
        .sort((a, b) => a.length - b.length);
    for (const comp of comps) {
        if (warnings.length >= MAX_CYCLE_WARNINGS)
            break;
        const members = new Set(comp);
        const start = [...comp].sort()[0];
        const cycle = cycleThrough(start, members, adj);
        const extra = comp.length > cycle.length - 1 ? ` (${comp.length} files entangled)` : '';
        const shown = cycle.length > 12 ? [...cycle.slice(0, 8), `… ${cycle.length - 10} more`, ...cycle.slice(-2)] : cycle;
        warnings.push(`Import cycle: ${shown.join(' → ')}${extra}`);
    }
    return warnings;
}
function moduleLabelForPath(filePath) {
    const norm = filePath.replace(/\\/g, '/');
    const srcIdx = norm.indexOf('/src/');
    if (srcIdx >= 0) {
        const rest = norm.slice(srcIdx + 5);
        const seg = rest.split('/')[0];
        return seg && !seg.includes('.') ? seg : null;
    }
    const pkg = norm.match(/^packages\/([^/]+)/);
    if (pkg)
        return pkg[1];
    return null;
}
/**
 * Build dependency graph from file contexts and resolved import map.
 */
async function buildDependencyGraph(fileContexts, dependencyMap) {
    const nodes = [];
    const edges = [];
    const now = new Date().toISOString();
    const idOf = new Map();
    for (const context of fileContexts) {
        const id = (0, core_1.generateId)(context.filePath);
        idOf.set(context.filePath, id);
        nodes.push({
            id,
            type: 'file',
            label: context.filePath,
            filePath: context.filePath,
            metadata: { language: context.language },
        });
    }
    const adj = new Map();
    for (const context of fileContexts) {
        const resolved = dependencyMap.get(context.filePath);
        adj.set(context.filePath, resolved?.runtime ?? []);
        if (!resolved)
            continue;
        const fromId = idOf.get(context.filePath);
        for (const target of resolved.resolved) {
            const toId = idOf.get(target);
            if (!toId)
                continue;
            edges.push({ source: fromId, target: toId, relation: 'imports' });
        }
    }
    const moduleClusters = new Map();
    for (const c of fileContexts) {
        const ml = moduleLabelForPath(c.filePath);
        if (!ml)
            continue;
        const arr = moduleClusters.get(ml) ?? [];
        arr.push(idOf.get(c.filePath));
        moduleClusters.set(ml, arr);
    }
    for (const [name, ids] of moduleClusters) {
        if (ids.length < 2)
            continue;
        nodes.push({
            id: `module_${(0, core_1.generateId)(name)}`,
            type: 'module',
            label: name,
            metadata: { moduleName: name, childFileIds: ids },
        });
    }
    const dbIds = new Set();
    const apiIds = new Set();
    for (const c of fileContexts) {
        const from = idOf.get(c.filePath);
        for (const d of c.dbAccess) {
            const id = `db_${(0, core_1.generateId)(d)}`;
            if (!dbIds.has(id)) {
                dbIds.add(id);
                nodes.push({ id, type: 'db', label: d, metadata: { dbHint: d } });
            }
            edges.push({ source: from, target: id, relation: 'reads_from' });
        }
        for (const a of c.apiUsage) {
            const id = `api_${(0, core_1.generateId)(a)}`;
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
//# sourceMappingURL=graphBuilder.js.map