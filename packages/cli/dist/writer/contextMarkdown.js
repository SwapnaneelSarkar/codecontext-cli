"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.buildFileSummaryFromContext = buildFileSummaryFromContext;
exports.fileImportFanIn = fileImportFanIn;
exports.buildContextMd = buildContextMd;
exports.buildClaudeMemoryMd = buildClaudeMemoryMd;
const INTERESTING_FUNCS = new Set([
    'main',
    'build',
    'initState',
    'dispose',
    'createState',
    'didChangeDependencies',
    'handler',
    'run',
    'start',
]);
function code(names) {
    return names.map((n) => `\`${n}\``).join(', ');
}
function roleOf(f) {
    return f.tags?.find((t) => t.startsWith('role:'))?.slice(5);
}
/**
 * Heuristic summary from parsed FileContext (no LLM).
 * `usedBy` = number of project files importing this one.
 */
function buildFileSummaryFromContext(fc, usedBy = 0) {
    const parts = [];
    const exportNames = fc.exports.filter(Boolean);
    if (exportNames.length > 0) {
        let phrase = exportNames.length <= 6
            ? code(exportNames)
            : `${exportNames.length} symbols (${code(exportNames.slice(0, 6))}, …)`;
        if (fc.language === 'Dart') {
            const widgetKind = fc.apiUsage.find((a) => a === 'flutter:StatefulWidget' || a === 'flutter:StatelessWidget');
            if (widgetKind) {
                const kind = widgetKind.replace('flutter:', '');
                phrase = `${kind} \`${exportNames[0]}\`${exportNames.length > 1 ? ` (+ ${exportNames.length - 1} more types)` : ''}`;
            }
        }
        parts.push(`Exports ${phrase}.`);
    }
    const fns = fc.functions;
    if (fns.length > 0) {
        const exported = new Set(exportNames);
        const ranked = [
            ...fns.filter((f) => INTERESTING_FUNCS.has(f.split('.').pop())),
            ...fns.filter((f) => !exported.has(f) && !INTERESTING_FUNCS.has(f.split('.').pop())),
        ];
        const keyNames = [...new Set(ranked)].slice(0, 5);
        if (keyNames.length) {
            parts.push(`${fns.length} function${fns.length === 1 ? '' : 's'}${keyNames.length < fns.length ? ' incl.' : ':'} ${code(keyNames)}.`);
        }
    }
    const deps = [...new Set(fc.dependencies)].filter((d) => d && !d.startsWith('.')).slice(0, 4);
    if (deps.length)
        parts.push(`Uses ${deps.join(', ')}.`);
    const labels = fc.apiUsage.filter((a) => !a.startsWith('flutter:Stat')).slice(0, 3);
    if (labels.length)
        parts.push(`Signals: ${labels.join(', ')}.`);
    if (usedBy > 0)
        parts.push(`Imported by ${usedBy} file${usedBy === 1 ? '' : 's'}.`);
    return parts.length ? parts.join(' ') : `${fc.language} file with no extracted symbols.`;
}
const PLURALS = {
    types: 'type files',
    cli: 'CLI files',
    util: 'utility files',
    config: 'config files',
    state: 'state files',
    entrypoint: 'entry points',
    repository: 'repositories',
};
function plural(role, n) {
    if (n === 1)
        return role === 'types' ? 'type file' : role === 'cli' ? 'CLI file' : role;
    return PLURALS[role] ?? `${role}s`;
}
function looksLikeFileSegment(segment) {
    return segment.includes('.') && !segment.endsWith('/');
}
function moduleKeyForPath(filePath) {
    const parts = filePath.split('/').filter(Boolean);
    if (parts.length === 0)
        return '/';
    if (parts[0] === 'lib') {
        if (parts.length >= 2 && !looksLikeFileSegment(parts[1])) {
            return `lib/${parts[1]}/`;
        }
        return 'lib/';
    }
    if (parts.length >= 2 && !looksLikeFileSegment(parts[1])) {
        return `${parts[0]}/${parts[1]}/`;
    }
    return `${parts[0]}/`;
}
function moduleDescription(files) {
    const langs = new Map();
    for (const f of files)
        langs.set(f.language, (langs.get(f.language) ?? 0) + 1);
    const roles = new Map();
    for (const f of files) {
        const r = roleOf(f);
        if (r && r !== 'module')
            roles.set(r, (roles.get(r) ?? 0) + 1);
    }
    const langsStr = [...langs.keys()].join(', ');
    const parts = [`${files.length} ${langsStr} file${files.length === 1 ? '' : 's'}`];
    const topRoles = [...roles.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
    if (topRoles.length)
        parts.push(topRoles.map(([r, n]) => `${n} ${plural(r, n)}`).join(', '));
    return parts.join(' — ') + '.';
}
function buildTwoLevelTree(files) {
    const tree = new Map();
    for (const f of files) {
        const parts = f.filePath.split('/').filter(Boolean);
        if (parts.length === 0)
            continue;
        const top = parts.length === 1 ? '(root)' : parts[0];
        if (!tree.has(top))
            tree.set(top, new Map());
        const seg = parts.length >= 3 ? parts[1] : '(files)';
        const m = tree.get(top);
        m.set(seg, (m.get(seg) ?? 0) + 1);
    }
    const lines = [];
    for (const top of [...tree.keys()].sort()) {
        const subs = tree.get(top);
        const total = [...subs.values()].reduce((a, b) => a + b, 0);
        if (top === '(root)') {
            lines.push(`- *(project root: ${total} file${total === 1 ? '' : 's'})*`);
            continue;
        }
        lines.push(`- \`${top}/\` (${total})`);
        const sorted = [...subs.entries()].sort((a, b) => b[1] - a[1]);
        for (const [s, n] of sorted.slice(0, 12)) {
            lines.push(s === '(files)' ? `  - *(${n} file${n === 1 ? '' : 's'} directly in \`${top}/\`)*` : `  - \`${top}/${s}/\` (${n})`);
        }
        if (sorted.length > 12)
            lines.push(`  - *… ${sorted.length - 12} more folders*`);
    }
    return lines.join('\n');
}
/** Number of project files that import each file (import edges only). */
function fileImportFanIn(graph) {
    const pathOf = new Map();
    const fanIn = new Map();
    for (const n of graph.nodes) {
        if (n.filePath) {
            pathOf.set(n.id, n.filePath);
            fanIn.set(n.filePath, 0);
        }
    }
    for (const e of graph.edges) {
        if (e.relation !== 'imports')
            continue;
        const p = pathOf.get(e.target);
        if (p)
            fanIn.set(p, (fanIn.get(p) ?? 0) + 1);
    }
    return fanIn;
}
function scoreKeyFile(fc, fanIn) {
    const base = fanIn * 1000 + fc.functions.length * 10 + fc.exports.length * 5 + fc.imports.length;
    const role = roleOf(fc);
    if (role === 'test' || role === 'types' || role === 'barrel' || role === 'config')
        return base * 0.1;
    if (role === 'entrypoint' || role === 'cli')
        return base + 2000;
    return base;
}
function rankKeyFiles(files, fanIn, n) {
    return [...files]
        .map((f) => ({ f, score: scoreKeyFile(f, fanIn.get(f.filePath) ?? 0) }))
        .sort((a, b) => b.score - a.score || a.f.filePath.localeCompare(b.f.filePath))
        .slice(0, n)
        .map((r) => r.f);
}
function countLabels(files, pick) {
    const m = new Map();
    for (const f of files)
        for (const l of pick(f))
            m.set(l, (m.get(l) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
function findEntrypoints(files) {
    return files
        .filter((f) => {
        const p = f.filePath;
        const role = roleOf(f);
        return (role === 'entrypoint' ||
            role === 'cli' && /(^|\/)(index|main|cli)\.[cm]?[jt]s$/.test(p) ||
            p.endsWith('main.dart') ||
            f.apiUsage.includes('flutter:GoRouter') ||
            /(^|\/)app\/(layout|page)\.[jt]sx?$/.test(p) ||
            /(^|\/)src\/(index|main|app|server)\.[cm]?[jt]sx?$/.test(p));
    })
        .sort((a, b) => a.filePath.split('/').length - b.filePath.split('/').length || a.filePath.localeCompare(b.filePath))
        .slice(0, 15);
}
function buildContextMd(projectName, files, graph) {
    const languages = countLabels(files, (f) => [f.language]).map(([l, n]) => `${l} (${n})`).join(', ');
    const fanIn = fileImportFanIn(graph);
    const keyFiles = rankKeyFiles(files, fanIn, 15);
    const byModule = new Map();
    for (const f of files) {
        const k = moduleKeyForPath(f.filePath);
        const arr = byModule.get(k) ?? [];
        arr.push(f);
        byModule.set(k, arr);
    }
    const moduleEntries = [...byModule.entries()].sort((a, b) => b[1].length - a[1].length);
    const pathOf = new Map();
    for (const n of graph.nodes)
        if (n.filePath)
            pathOf.set(n.id, n.filePath);
    const moduleEdges = new Map();
    for (const e of graph.edges) {
        if (e.relation !== 'imports')
            continue;
        const sp = pathOf.get(e.source);
        const tp = pathOf.get(e.target);
        if (!sp || !tp)
            continue;
        const sm = moduleKeyForPath(sp);
        const tm = moduleKeyForPath(tp);
        if (sm === tm)
            continue;
        if (!moduleEdges.has(sm))
            moduleEdges.set(sm, new Map());
        const inner = moduleEdges.get(sm);
        inner.set(tm, (inner.get(tm) ?? 0) + 1);
    }
    const lines = [
        `# Project: ${projectName}`,
        '',
        `Generated: ${graph.generatedAt} | Files: ${files.length} | Languages: ${languages}`,
        '',
        '## Project Structure',
        '',
        buildTwoLevelTree(files),
        '',
        '## Modules',
        '',
    ];
    for (const [name, group] of moduleEntries.slice(0, 40)) {
        lines.push(`- **${name}** — ${moduleDescription(group)}`);
    }
    if (moduleEntries.length > 40)
        lines.push(`- *… ${moduleEntries.length - 40} more modules*`);
    lines.push('');
    lines.push('## Key Files', '');
    for (const f of keyFiles) {
        const fi = fanIn.get(f.filePath) ?? 0;
        const role = roleOf(f);
        lines.push(`### \`${f.filePath}\``);
        lines.push('');
        lines.push(`${role && role !== 'module' ? `*${role}* · ` : ''}imported by ${fi} file${fi === 1 ? '' : 's'} · ${f.functions.length} functions · ${f.exports.length} exports`);
        lines.push('');
        if (f.purpose)
            lines.push(`- **Purpose:** ${f.purpose}`);
        if (f.summary && f.summary !== f.purpose)
            lines.push(`- **What it does:** ${f.summary}`);
        if (f.exports.length) {
            lines.push(`- **Exports:** ${code(f.exports.slice(0, 12))}${f.exports.length > 12 ? ', …' : ''}`);
        }
        const fns = f.functions.filter((fn) => !f.exports.includes(fn));
        if (fns.length)
            lines.push(`- **Functions:** ${code(fns.slice(0, 10))}${fns.length > 10 ? ', …' : ''}`);
        lines.push('');
    }
    lines.push('## Dependencies & Relationships', '');
    if (moduleEdges.size === 0) {
        lines.push('*(No cross-module import edges resolved, or single module.)*');
    }
    else {
        const rows = [];
        for (const [from, toMap] of moduleEdges)
            for (const [to, count] of toMap)
                rows.push([from, to, count]);
        rows.sort((a, b) => b[2] - a[2] || a[0].localeCompare(b[0]));
        for (const [from, to, count] of rows.slice(0, 40)) {
            lines.push(`- **${from}** → **${to}** (${count} import${count === 1 ? '' : 's'})`);
        }
        if (rows.length > 40)
            lines.push(`- *… and ${rows.length - 40} more module pairs*`);
    }
    lines.push('');
    const cycles = graph.circularDependencyWarnings ?? [];
    if (cycles.length) {
        lines.push('## Import Cycles', '');
        for (const c of cycles.slice(0, 15))
            lines.push(`- ${c.replace(/^Import cycle: /, '')}`);
        if (cycles.length > 15)
            lines.push(`- *… ${cycles.length - 15} more (see index.json \`warnings\`)*`);
        lines.push('');
    }
    lines.push('## Frameworks & Patterns', '');
    const api = countLabels(files, (f) => f.apiUsage);
    if (api.length === 0)
        lines.push('*(No framework / routing / state-management signals detected.)*');
    for (const [label, n] of api.slice(0, 25))
        lines.push(`- ${label} (${n} file${n === 1 ? '' : 's'})`);
    lines.push('');
    lines.push('## External Dependencies', '');
    const deps = countLabels(files, (f) => [...new Set(f.dependencies)]);
    if (deps.length === 0)
        lines.push('*(No external package imports extracted.)*');
    for (const [d, n] of deps.slice(0, 25))
        lines.push(`- ${d} (${n})`);
    lines.push('');
    lines.push('## Database & Storage', '');
    const db = countLabels(files, (f) => f.dbAccess);
    if (db.length === 0)
        lines.push('*(No database/storage access detected.)*');
    for (const [d, n] of db)
        lines.push(`- ${d} (${n} file${n === 1 ? '' : 's'})`);
    lines.push('');
    return lines.join('\n');
}
function inferProjectPurpose(files, projectName) {
    const counts = countLabels(files, (f) => [f.language]);
    const [primary, n] = counts[0] ?? ['Unknown', 0];
    const hasLib = files.some((f) => f.filePath.startsWith('lib/'));
    const api = new Set(files.flatMap((f) => f.apiUsage));
    if (primary === 'Dart' && hasLib) {
        return `**${projectName}** is a **Flutter/Dart** application (${n} Dart files). App code lives in \`lib/\`.`;
    }
    const frameworks = [
        api.has('nextjs') || api.has('next_route') ? 'Next.js' : '',
        api.has('react') ? 'React' : '',
        api.has('express') ? 'Express' : '',
        api.has('fastapi') ? 'FastAPI' : '',
        api.has('flask') ? 'Flask' : '',
        api.has('django') ? 'Django' : '',
        api.has('go:gin') ? 'Gin' : '',
    ].filter(Boolean);
    const mix = counts.map(([l, c]) => `${l} ${c}`).join(', ');
    return `**${projectName}** is primarily **${primary}** (${mix})${frameworks.length ? ` using ${frameworks.join(', ')}` : ''}.`;
}
function buildClaudeMemoryMd(projectName, files, graph) {
    const purpose = inferProjectPurpose(files, projectName);
    const structure = buildTwoLevelTree(files);
    const entrypoints = findEntrypoints(files);
    const fanIn = fileImportFanIn(graph);
    const byModule = new Map();
    for (const f of files) {
        const k = moduleKeyForPath(f.filePath);
        const arr = byModule.get(k) ?? [];
        arr.push(f);
        byModule.set(k, arr);
    }
    const topModules = [...byModule.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 12);
    const topKey = rankKeyFiles(files, fanIn, 12);
    const patterns = countLabels(files, (f) => f.apiUsage).slice(0, 10);
    const lines = [
        `# ${projectName} — codebase guide`,
        '',
        'This file is generated by CodeContext. Use it as the primary orientation doc before editing.',
        '',
        '## What this project is',
        '',
        purpose,
        '',
        '## Folder structure (top two levels)',
        '',
        structure,
        '',
        '## Entry points',
        '',
    ];
    if (entrypoints.length) {
        for (const e of entrypoints)
            lines.push(`- \`${e.filePath}\` — ${e.purpose}`);
    }
    else {
        lines.push('- No obvious entry point detected; search for `main(` or your framework’s bootstrap file.');
    }
    lines.push('');
    if (patterns.length) {
        lines.push('## Frameworks & patterns (detected)', '');
        for (const [p, n] of patterns)
            lines.push(`- ${p} (${n})`);
        lines.push('');
    }
    lines.push('## Main modules (by path group)', '');
    for (const [name, group] of topModules) {
        lines.push(`- **${name}** — ${moduleDescription(group)}`);
    }
    lines.push('');
    lines.push('## How to navigate', '', '1. Start with **Highest-impact files** below, then **Key Files** in `.ai-context/CONTEXT.md`.', '2. Search by topic: `codecontext query "<question>"` (BM25 over purposes, summaries and symbols).', '3. Per-file detail (imports with resolved paths, functions, signals): `.ai-context/files/<slug>.json`.', '4. Dependency graph: `.ai-context/graph.json` (nodes = files, edges = resolved imports).', '', '### Highest-impact files (start here)', '', ...topKey.map((f) => `- \`${f.filePath}\` — ${f.purpose} (imported by ${fanIn.get(f.filePath) ?? 0})`), '');
    return lines.join('\n');
}
//# sourceMappingURL=contextMarkdown.js.map