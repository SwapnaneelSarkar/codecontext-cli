"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.npmPackageName = npmPackageName;
exports.pythonTopModule = pythonTopModule;
exports.goModuleKey = goModuleKey;
exports.dartDependencyKey = dartDependencyKey;
exports.finalizeExtracted = finalizeExtracted;
exports.extractJsTsLike = extractJsTsLike;
exports.extractPython = extractPython;
exports.extractGo = extractGo;
exports.extractDart = extractDart;
/**
 * Regex/lexer extraction. Primary path for Go and Dart; fallback for JS/TS and
 * Python when Tree-sitter is unavailable. All matching runs on comment-stripped
 * text, and structure scanning on text with string contents blanked as well.
 */
const sourceText_1 = require("./sourceText");
function npmPackageName(spec) {
    if (spec.startsWith('.') || spec.startsWith('/') || spec.includes(':') && !spec.startsWith('node:')) {
        return null;
    }
    const s = spec.replace(/^node:/, '');
    if (s.startsWith('@')) {
        const parts = s.split('/');
        return parts.length >= 2 && parts[0].length > 1 ? `${parts[0]}/${parts[1]}` : null;
    }
    return s.split('/')[0] || null;
}
function pythonTopModule(spec) {
    if (spec.startsWith('.'))
        return null;
    return spec.split('.')[0] || null;
}
/** github.com/gin-gonic/gin/render → github.com/gin-gonic/gin; net/http stays net/http */
function goModuleKey(spec) {
    const parts = spec.split('/');
    if (parts[0].includes('.')) {
        return parts.slice(0, parts[0] === 'gopkg.in' ? 2 : 3).join('/');
    }
    return spec;
}
function dartDependencyKey(spec) {
    const s = spec.trim();
    if (s.startsWith('package:')) {
        return s.slice('package:'.length).split('/')[0] || null;
    }
    if (s.startsWith('dart:'))
        return s;
    return null;
}
function dependencyOf(spec, style) {
    switch (style) {
        case 'js':
            return npmPackageName(spec);
        case 'python':
            return pythonTopModule(spec);
        case 'go':
            return goModuleKey(spec);
        case 'dart':
            return dartDependencyKey(spec);
    }
}
/** Dedupe and derive imports/dependencies. Shared by Tree-sitter and regex paths. */
function finalizeExtracted(partial, style) {
    const byKey = new Map();
    for (const d of partial.importDetails) {
        const spec = d.specifier.trim();
        if (!spec)
            continue;
        const key = `${spec}\0${d.isDynamic}`;
        const prev = byKey.get(key);
        if (!prev) {
            byKey.set(key, { ...d, specifier: spec });
            continue;
        }
        // A value import wins over a type-only one; merge Python names.
        if (prev.isTypeOnly && !d.isTypeOnly)
            prev.isTypeOnly = false;
        if (d.names)
            prev.names = [...new Set([...(prev.names ?? []), ...d.names])];
    }
    const importDetails = [...byKey.values()].map((d) => {
        const out = { specifier: d.specifier, isDynamic: d.isDynamic };
        if (d.isTypeOnly)
            out.isTypeOnly = true;
        if (d.names?.length)
            out.names = d.names;
        return out;
    });
    const dependencies = new Set();
    for (const d of importDetails) {
        const dep = dependencyOf(d.specifier, style);
        if (dep)
            dependencies.add(dep);
    }
    return {
        imports: [...new Set(importDetails.map((d) => d.specifier))],
        importDetails,
        exports: [...new Set(partial.exports.filter(Boolean))],
        functions: [...new Set(partial.functions.filter(Boolean))],
        dependencies: [...dependencies],
        hints: [...new Set(partial.hints ?? [])],
    };
}
function views(source, style) {
    return {
        text: (0, sourceText_1.stripComments)(source, style),
        code: (0, sourceText_1.stripComments)(source, style, { blankStrings: true }),
    };
}
function allMatches(re, s) {
    const out = [];
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(s))) {
        out.push(m);
        if (m[0].length === 0)
            re.lastIndex++;
    }
    return out;
}
// ---------------------------------------------------------------------------
// JavaScript / TypeScript (fallback)
// ---------------------------------------------------------------------------
function extractJsTsLike(source) {
    const { text, code } = views(source, 'js');
    const depth = (0, sourceText_1.braceDepths)(code);
    const importDetails = [];
    const exports = [];
    const functions = [];
    const hints = [];
    for (const m of allMatches(/\bimport\s+(type\s+)?(?:[\w$*{}\s,]+?\s+from\s*)?['"]([^'"\n]+)['"]/g, text)) {
        importDetails.push({ specifier: m[2], isDynamic: false, isTypeOnly: !!m[1] });
    }
    let reexports = 0;
    for (const m of allMatches(/\bexport\s+(type\s+)?(\*(?:\s+as\s+([\w$]+))?|\{([^}]*)\})\s*from\s*['"]([^'"\n]+)['"]/g, text)) {
        reexports++;
        importDetails.push({ specifier: m[5], isDynamic: false, isTypeOnly: !!m[1] });
        if (m[3])
            exports.push(m[3]);
        if (m[4])
            exports.push(...clauseNames(m[4]));
    }
    for (const m of allMatches(/\brequire\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g, text)) {
        importDetails.push({ specifier: m[1], isDynamic: false });
    }
    for (const m of allMatches(/\bimport\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g, text)) {
        importDetails.push({ specifier: m[1], isDynamic: true });
    }
    const topLevel = (idx) => depth[idx] === 0;
    for (const m of allMatches(/\bexport\s+(?:declare\s+)?(default\s+)?(?:async\s+)?(?:abstract\s+)?(function\*?|class|const|let|var|interface|type|enum|namespace)\s+([\w$]+)/g, code)) {
        if (!topLevel(m.index))
            continue;
        exports.push(m[3]);
    }
    for (const m of allMatches(/\bexport\s+default\s+(?!function|class|async|abstract)([\w$]+)/g, code)) {
        if (topLevel(m.index))
            exports.push(m[1]);
    }
    for (const m of allMatches(/\bexport\s+default\s+(?:async\s+)?(?:function\*?|class)\s*[({<]/g, code)) {
        if (topLevel(m.index))
            exports.push('default');
    }
    for (const m of allMatches(/\bexport\s+(?:type\s+)?\{([^}]*)\}(?!\s*from)/g, code)) {
        if (topLevel(m.index))
            exports.push(...clauseNames(m[1]));
    }
    for (const m of allMatches(/\b(?:module\.)?exports\.([\w$]+)\s*=/g, code)) {
        exports.push(m[1]);
    }
    for (const m of allMatches(/\bfunction\*?\s+([\w$]+)\s*[<(]/g, code)) {
        if (topLevel(m.index))
            functions.push(m[1]);
    }
    for (const m of allMatches(/\b(?:const|let|var)\s+([\w$]+)\s*(?::[^=;]+)?=\s*(?:async\s+)?(?:function\b|(?:<[^>]*>\s*)?\([^)]*\)\s*(?::[^=;{]+)?=>|[\w$]+\s*=>)/g, code)) {
        if (topLevel(m.index))
            functions.push(m[1]);
    }
    if (/^#!.*\bnode\b/.test(source))
        hints.push('shebang');
    if (/<[A-Z][\w.]*[\s/>]|<\/[a-z]+>|<>\s*$/m.test(code) && /return\s*\(?\s*</.test(code)) {
        hints.push('jsx');
    }
    const statements = code.split(/[;\n]/).filter((l) => l.trim()).length;
    if (reexports > 0 && reexports >= statements - importDetails.length)
        hints.push('reexport-only');
    return finalizeExtracted({ importDetails, exports, functions, hints }, 'js');
}
function clauseNames(clause) {
    return clause
        .split(',')
        .map((part) => {
        const p = part.trim().replace(/^type\s+/, '');
        const as = p.split(/\s+as\s+/);
        return (as[1] ?? as[0]).trim().replace(/^['"]|['"]$/g, '');
    })
        .filter((n) => /^[\w$]+$/.test(n));
}
// ---------------------------------------------------------------------------
// Python (fallback)
// ---------------------------------------------------------------------------
function extractPython(source) {
    const code = (0, sourceText_1.stripComments)(source, 'python', { blankStrings: true });
    const importDetails = [];
    const functions = [];
    const publicNames = [];
    const hints = [];
    // Join parenthesised / backslash-continued import lines.
    const joined = code.replace(/\(([^()]*)\)/g, (m) => m.replace(/\n/g, ' ')).replace(/\\\n/g, ' ');
    for (const m of allMatches(/^[ \t]*from[ \t]+(\.*[\w.]*)[ \t]+import[ \t]+\(?([^)\n]+)\)?/gm, joined)) {
        const names = m[2]
            .split(',')
            .map((n) => n.trim().split(/\s+as\s+/)[0].trim())
            .filter((n) => /^[\w*]+$/.test(n) && n !== '*');
        importDetails.push({ specifier: m[1], isDynamic: false, names: names.length ? names : undefined });
    }
    for (const m of allMatches(/^[ \t]*import[ \t]+([^\n]+)/gm, joined)) {
        for (const part of m[1].split(',')) {
            const mod = part.trim().split(/\s+as\s+/)[0].trim();
            if (/^[\w.]+$/.test(mod))
                importDetails.push({ specifier: mod, isDynamic: false });
        }
    }
    let currentClass = null;
    /** Class header still open (`class X(A,` continues on the next line) */
    let inHeader = false;
    /** Indentation of the class body's direct members (first statement inside it) */
    let memberIndent = -1;
    /** Open triple-quote delimiter carried across lines (contents are blanked, delimiters kept) */
    let openTriple = null;
    for (const line of code.split('\n')) {
        const insideString = openTriple !== null;
        for (const m of line.matchAll(/"""|\'\'\'/g)) {
            if (!openTriple)
                openTriple = m[0];
            else if (m[0] === openTriple)
                openTriple = null;
        }
        // A line that starts inside a multi-line string (e.g. its closing `"""` at
        // column 0) is not structure and must not end the current class.
        if (insideString || !line.trim())
            continue;
        const indent = line.length - line.trimStart().length;
        if (inHeader) {
            if (/:\s*$/.test(line))
                inHeader = false;
            continue;
        }
        if (currentClass && indent === 0)
            currentClass = null;
        if (currentClass && memberIndent < 0)
            memberIndent = indent;
        const cls = /^class\s+(\w+)/.exec(line);
        if (cls) {
            currentClass = cls[1];
            memberIndent = -1;
            inHeader = !/:\s*(\S.*)?$/.test(line.replace(/\([^()]*\)/g, '()'));
            if (!cls[1].startsWith('_'))
                publicNames.push(cls[1]);
            continue;
        }
        const def = /^(\s*)(?:async\s+)?def\s+(\w+)\s*\(/.exec(line);
        if (!def)
            continue;
        if (indent === 0) {
            functions.push(def[2]);
            if (!def[2].startsWith('_'))
                publicNames.push(def[2]);
        }
        else if (currentClass && indent === memberIndent && def[2] !== '__init__') {
            functions.push(`${currentClass}.${def[2]}`);
        }
    }
    // __all__ needs the string contents, so read it from the comment-stripped text.
    const text = (0, sourceText_1.stripComments)(source, 'python');
    const dunderAll = /^__all__\s*(?::[^=\n]+)?=\s*([[(][^\])]*[\])]|[^\n]+)/m.exec(text);
    const exports = dunderAll
        ? allMatches(/['"]([\w.]+)['"]/g, dunderAll[1]).map((m) => m[1])
        : publicNames;
    if (/^if\s+__name__\s*==\s*['"]__main__['"]/m.test(text))
        hints.push('main-guard');
    return finalizeExtracted({ importDetails, exports, functions, hints }, 'python');
}
// ---------------------------------------------------------------------------
// Go
// ---------------------------------------------------------------------------
function extractGo(source) {
    const { text, code } = views(source, 'go');
    const importDetails = [];
    const functions = [];
    const exports = [];
    const hints = [];
    for (const block of allMatches(/^import\s*\(([\s\S]*?)\)/gm, text)) {
        for (const m of allMatches(/^\s*(?:[\w.]+\s+)?"([^"]+)"/gm, block[1])) {
            importDetails.push({ specifier: m[1], isDynamic: false });
        }
    }
    for (const m of allMatches(/^import\s+(?:[\w.]+\s+)?"([^"]+)"/gm, text)) {
        importDetails.push({ specifier: m[1], isDynamic: false });
    }
    for (const m of allMatches(/^func\s+(?:\(\s*(?:\w+\s+)?\*?\s*(\w+)(?:\[[^\]]*\])?\s*\)\s*)?(\w+)\s*[[(]/gm, code)) {
        const recv = m[1];
        const name = m[2];
        functions.push(recv ? `${recv}.${name}` : name);
        if (!recv && /^[A-Z]/.test(name))
            exports.push(name);
    }
    for (const m of allMatches(/^type\s+(\w+)/gm, code)) {
        if (/^[A-Z]/.test(m[1]))
            exports.push(m[1]);
    }
    for (const block of allMatches(/^(type|const|var)\s*\(([\s\S]*?)^\)/gm, code)) {
        // Only names at the block's own indent — not fields inside struct literals.
        const lines = block[2].split('\n').filter((l) => l.trim());
        const indent = lines.length ? /^\s*/.exec(lines[0])[0] : '';
        for (const l of lines) {
            if (/^\s*/.exec(l)[0] !== indent)
                continue;
            const m = /^\s*([A-Z]\w*)\b/.exec(l);
            if (m)
                exports.push(m[1]);
        }
    }
    for (const m of allMatches(/^(?:const|var)\s+([A-Z]\w*)/gm, code))
        exports.push(m[1]);
    if (/^package\s+main\b/m.test(code) && functions.includes('main'))
        hints.push('main');
    return finalizeExtracted({ importDetails, exports, functions, hints }, 'go');
}
// ---------------------------------------------------------------------------
// Dart
// ---------------------------------------------------------------------------
const DART_MODIFIERS = new Set([
    'static', 'external', 'abstract', 'factory', 'const', 'final', 'late',
    'covariant', 'override', 'required', 'async',
]);
const DART_NOT_A_TYPE = new Set([
    'return', 'await', 'throw', 'new', 'else', 'case', 'yield', 'in', 'is', 'as',
    'if', 'for', 'while', 'switch', 'catch', 'assert', 'do', 'try', 'var', 'super',
    'this', 'print', 'when', 'on',
]);
const DART_RESERVED_NAMES = new Set([
    'if', 'for', 'while', 'switch', 'catch', 'return', 'throw', 'assert', 'await',
    'super', 'this', 'print', 'setState',
]);
function extractDart(source) {
    const { text, code } = views(source, 'dart');
    const depth = (0, sourceText_1.braceDepths)(code);
    const importDetails = [];
    const exports = [];
    const functions = [];
    const hints = [];
    for (const m of allMatches(/^\s*(import|export|part)\s+(?!of\b)['"]([^'"]+)['"]/gm, text)) {
        importDetails.push({ specifier: m[2], isDynamic: false });
    }
    // Types (class / mixin / enum / extension / typedef) and their body ranges.
    const types = [];
    for (const m of allMatches(/^\s*(?:(?:abstract|sealed|base|final|interface|mixin)\s+)*(class|mixin|enum|extension(?:\s+type)?)\s+(\w+)?[^{;]*\{/gm, code)) {
        if (depth[m.index + m[0].length - 1] !== 0)
            continue;
        const name = m[2] && m[2] !== 'on' ? m[2] : '';
        const bodyStart = m.index + m[0].length - 1;
        const bodyEnd = (0, sourceText_1.matchBracket)(code, bodyStart);
        types.push({ name, bodyStart, bodyEnd: bodyEnd < 0 ? code.length : bodyEnd });
        if (name && !name.startsWith('_'))
            exports.push(name);
    }
    for (const m of allMatches(/^typedef\s+(\w+)/gm, code)) {
        if (!m[1].startsWith('_'))
            exports.push(m[1]);
    }
    const containerAt = (idx) => {
        const d = depth[idx];
        if (d === 0)
            return null; // top level
        if (d > 1)
            return undefined; // inside a function body
        for (const t of types) {
            if (idx > t.bodyStart && idx < t.bodyEnd && d === 1)
                return t;
        }
        return undefined; // nested inside a function body
    };
    /** Text between the previous statement boundary and `idx` at the same depth. */
    const declPrefix = (idx) => {
        let k = idx - 1;
        while (k >= 0 && !';{}'.includes(code[k]))
            k--;
        return code.slice(k + 1, idx);
    };
    const pushMember = (owner, name) => {
        functions.push(owner?.name ? `${owner.name}.${name}` : name);
    };
    for (const m of allMatches(/([A-Za-z_$][\w$]*)\s*(<[^;{}()=]*>)?\s*\(/g, code)) {
        const name = m[1];
        const idx = m.index;
        if (DART_RESERVED_NAMES.has(name))
            continue;
        const owner = containerAt(idx);
        if (owner === undefined)
            continue;
        if (code[idx - 1] === '.')
            continue; // named constructor / call chain
        if (owner?.name && name === owner.name)
            continue; // constructor
        const prefix = declPrefix(idx)
            .replace(/@[\w.]+(\([^)]*\))?/g, ' ')
            .replace(/<[^<>]*(<[^<>]*>[^<>]*)*>/g, '')
            .trim();
        if (/[=,()!&|]/.test(prefix))
            continue;
        const tokens = prefix.split(/\s+/).filter(Boolean);
        const rest = tokens.filter((t) => !DART_MODIFIERS.has(t));
        if (rest.length > 1 && !(rest.length === 2 && rest[1] === 'operator'))
            continue;
        const type = rest[0];
        if (type && (DART_NOT_A_TYPE.has(type) || !/^[A-Za-z_$][\w$.]*\??$/.test(type)))
            continue;
        const open = idx + m[0].length - 1;
        const close = (0, sourceText_1.matchBracket)(code, open);
        if (close < 0)
            continue;
        const after = code.slice(close + 1, close + 16).trimStart();
        const isBody = after.startsWith('{') || after.startsWith('=>') || /^(async|sync)\b/.test(after);
        const isAbstract = after.startsWith(';') && (!!type || tokens.includes('external') || tokens.includes('abstract'));
        if (!isBody && !isAbstract)
            continue;
        if (!type && /^[A-Z]/.test(name) && owner === null)
            continue; // top-level call-like
        pushMember(owner, name);
    }
    // Getters have no parameter list (setters are caught above with `set` as the "type").
    for (const m of allMatches(/\bget\s+([\w$]+)\s*(?==>|\{|async\b)/g, code)) {
        const owner = containerAt(m.index);
        if (owner === undefined)
            continue;
        if (/[=,()!&|]/.test(declPrefix(m.index).replace(/@[\w.]+(\([^)]*\))?/g, '')))
            continue;
        pushMember(owner, m[1]);
    }
    if (functions.includes('main'))
        hints.push('main');
    // Only `library` / `import` / `export` / `part` directives → a barrel file.
    const rest = code.replace(/^\s*(library\b[^;]*|import\s+['"][^;]*|export\s+['"][^;]*|part\s+[^;]*);/gm, '');
    if (!rest.trim() && /^\s*export\s+['"]/m.test(text))
        hints.push('reexport-only');
    return finalizeExtracted({ importDetails, exports, functions, hints }, 'dart');
}
//# sourceMappingURL=regexExtract.js.map