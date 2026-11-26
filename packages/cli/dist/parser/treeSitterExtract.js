"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.treeSitterAvailable = treeSitterAvailable;
exports.extractTsJsTree = extractTsJsTree;
const regexExtract_1 = require("./regexExtract");
let loaded;
const parsers = new Map();
const queries = new Map();
function load() {
    if (loaded !== undefined)
        return loaded;
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const Parser = require('tree-sitter');
        const grammars = {};
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const ts = require('tree-sitter-typescript');
            grammars.typescript = ts.typescript;
            grammars.tsx = ts.tsx;
        }
        catch {
            /* grammar missing */
        }
        loaded = { Parser, grammars };
    }
    catch {
        loaded = null;
    }
    return loaded;
}
function parserFor(g) {
    const cached = parsers.get(g);
    if (cached)
        return cached;
    const l = load();
    const lang = l?.grammars[g];
    if (!l || !lang)
        return null;
    try {
        const p = new l.Parser();
        p.setLanguage(lang);
        // Some malformed TSX/JS sends the 0.21 runtime into an endless loop; give up
        // after a bounded time and let the regex extractor handle the file.
        if (typeof p.setTimeoutMicros === 'function')
            p.setTimeoutMicros(PARSE_TIMEOUT_MICROS);
        parsers.set(g, p);
        return p;
    }
    catch {
        return null;
    }
}
// Predicates keep matches to the handful of shapes we care about.
const JS_QUERY = `
((call_expression function: (identifier) @req arguments: (arguments . (string) @src)) (#eq? @req "require"))
(call_expression function: (import) arguments: (arguments . (string) @dyn))
((assignment_expression
   left: (member_expression object: (identifier) @eobj property: (property_identifier) @eprop)
   right: (_) @rhs)
 (#match? @eobj "^(exports|module)$"))
((assignment_expression
   left: (member_expression
     object: (member_expression object: (identifier) @mm property: (property_identifier) @me)
     property: (property_identifier) @eprop)
   right: (_) @rhs)
 (#eq? @mm "module") (#eq? @me "exports"))
((call_expression
   function: (member_expression object: (identifier) @obj property: (property_identifier) @prop)
   arguments: (arguments . (identifier) @target . (string) @defname))
 (#eq? @obj "Object") (#eq? @prop "defineProperty") (#eq? @target "exports"))
((call_expression function: (identifier) @exportfn arguments: (arguments . (identifier) @exportobj . (object) @exportmap))
 (#eq? @exportobj "exports"))
`;
function queryFor(g) {
    if (queries.has(g))
        return queries.get(g);
    const l = load();
    const lang = l?.grammars[g];
    let q = null;
    if (l && lang) {
        try {
            q = new l.Parser.Query(lang, JS_QUERY);
        }
        catch {
            q = null;
        }
    }
    queries.set(g, q);
    return q;
}
const PARSE_TIMEOUT_MICROS = 1500000;
function parse(g, source) {
    const p = parserFor(g);
    if (!p)
        return null;
    try {
        // tree-sitter 0.21 rejects inputs over its 32 KiB default buffer without this.
        const tree = p.parse(source, null, { bufferSize: source.length * 2 + 1024 });
        if (tree)
            return tree.rootNode;
    }
    catch {
        /* fall through */
    }
    // Timed out or failed: clear the half-finished parse so the next file starts clean.
    try {
        p.reset();
    }
    catch {
        /* ignore */
    }
    return null;
}
let commentQuery;
/** Source with comment nodes blanked (offsets kept) — exact, unlike a lexer on JSX text. */
function blankComments(root, source) {
    if (commentQuery === undefined) {
        try {
            commentQuery = new (load().Parser.Query)(load().grammars.tsx, '(comment) @c');
        }
        catch {
            commentQuery = null;
        }
    }
    if (!commentQuery)
        return undefined;
    const caps = commentQuery.captures(root);
    if (caps.length === 0)
        return source;
    const parts = [];
    let last = 0;
    for (const c of caps) {
        const { startIndex, endIndex } = c.node;
        if (startIndex < last)
            continue;
        parts.push(source.slice(last, startIndex), source.slice(startIndex, endIndex).replace(/[^\n]/g, ' '));
        last = endIndex;
    }
    parts.push(source.slice(last));
    return parts.join('');
}
function treeSitterAvailable() {
    return parserFor('typescript') !== null;
}
function unquote(text) {
    return text.length >= 2 ? text.slice(1, -1) : text;
}
function stripQuotes(text) {
    return text.replace(/^['"]|['"]$/g, '');
}
function hasError(node) {
    return typeof node.hasError === 'function' ? node.hasError() : !!node.hasError;
}
function field(node, name) {
    return node.childForFieldName(name) ?? null;
}
// ---------------------------------------------------------------------------
// TypeScript / JavaScript
// ---------------------------------------------------------------------------
const FUNCTION_VALUES = new Set([
    'arrow_function',
    'function_expression',
    'function',
    'generator_function',
]);
function isFunctionValue(v) {
    if (!v)
        return false;
    if (FUNCTION_VALUES.has(v.type))
        return true;
    // memo(() => …), forwardRef(function X() {}), withAuth(handler => …)
    if (v.type === 'call_expression') {
        const args = field(v, 'arguments');
        return !!args?.namedChildren.some((a) => FUNCTION_VALUES.has(a.type));
    }
    return false;
}
function classMembers(cls, className, functions) {
    const body = field(cls, 'body');
    if (!body)
        return;
    for (const m of body.namedChildren) {
        let name = null;
        if (m.type === 'method_definition' ||
            m.type === 'abstract_method_signature' ||
            m.type === 'method_signature') {
            name = field(m, 'name')?.text ?? null;
        }
        else if (m.type === 'public_field_definition' || m.type === 'field_definition') {
            if (isFunctionValue(field(m, 'value'))) {
                name = (field(m, 'name') ?? field(m, 'property'))?.text ?? null;
            }
        }
        if (name && name !== 'constructor')
            functions.push(`${className}.${name}`);
    }
}
/** Record a declaration's functions/methods and return the names it binds. */
function visitDeclaration(decl, functions) {
    switch (decl.type) {
        case 'function_declaration':
        case 'generator_function_declaration':
        case 'function_signature': {
            const name = field(decl, 'name')?.text;
            if (name)
                functions.push(name);
            return { names: name ? [name] : [] };
        }
        case 'class_declaration':
        case 'abstract_class_declaration':
        case 'class': {
            const name = field(decl, 'name')?.text;
            if (name)
                classMembers(decl, name, functions);
            return { names: name ? [name] : [] };
        }
        case 'lexical_declaration':
        case 'variable_declaration': {
            const names = [];
            for (const d of decl.namedChildren) {
                if (d.type !== 'variable_declarator')
                    continue;
                const nameNode = field(d, 'name');
                if (!nameNode)
                    continue;
                if (nameNode.type === 'identifier') {
                    names.push(nameNode.text);
                    const value = field(d, 'value');
                    if (isFunctionValue(value))
                        functions.push(nameNode.text);
                    else if (value?.type === 'class')
                        classMembers(value, nameNode.text, functions);
                }
                else {
                    // export const { a, b } = obj
                    for (const id of nameNode.descendantsOfType([
                        'shorthand_property_identifier_pattern',
                        'identifier',
                    ])) {
                        names.push(id.text);
                    }
                }
            }
            return { names };
        }
        case 'interface_declaration':
        case 'type_alias_declaration':
        case 'enum_declaration':
        case 'module':
        case 'internal_module': {
            const name = field(decl, 'name')?.text;
            return { names: name && !/^['"]/.test(name) ? [name] : [] };
        }
        case 'ambient_declaration': {
            const inner = decl.namedChildren[0];
            return inner ? visitDeclaration(inner, functions) : { names: [] };
        }
        default:
            return { names: [] };
    }
}
function exportClauseNames(clause) {
    const names = [];
    for (const spec of clause.namedChildren) {
        if (spec.type !== 'export_specifier')
            continue;
        const alias = field(spec, 'alias');
        const name = field(spec, 'name');
        const n = (alias ?? name)?.text;
        if (n)
            names.push(stripQuotes(n));
    }
    return names;
}
function extractTsJsTree(source, ext) {
    const grammar = ext === 'ts' || ext === 'mts' || ext === 'cts' ? 'typescript' : 'tsx';
    const root = parse(grammar, source);
    if (!root)
        return null;
    const importDetails = [];
    const exports = [];
    const functions = [];
    const hints = new Set();
    let reexportCount = 0;
    let otherStatements = 0;
    for (const stmt of root.namedChildren) {
        switch (stmt.type) {
            case 'import_statement': {
                const isTypeOnly = stmt.children[1]?.type === 'type';
                let src = field(stmt, 'source');
                if (!src) {
                    // import x = require('y')
                    const req = stmt.namedChildren.find((c) => c.type === 'import_require_clause');
                    src = req ? field(req, 'source') : null;
                }
                if (src)
                    importDetails.push({ specifier: unquote(src.text), isDynamic: false, isTypeOnly });
                break;
            }
            case 'export_statement': {
                const src = field(stmt, 'source');
                const isTypeOnly = stmt.children[1]?.type === 'type';
                if (src) {
                    reexportCount++;
                    importDetails.push({ specifier: unquote(src.text), isDynamic: false, isTypeOnly });
                    for (const c of stmt.namedChildren) {
                        if (c.type === 'export_clause')
                            exports.push(...exportClauseNames(c));
                        if (c.type === 'namespace_export') {
                            const n = c.namedChildren[c.namedChildren.length - 1]?.text;
                            if (n)
                                exports.push(n);
                        }
                    }
                    break;
                }
                otherStatements++;
                const isDefault = stmt.children.some((c) => c.type === 'default');
                const decl = field(stmt, 'declaration');
                if (decl) {
                    const { names } = visitDeclaration(decl, functions);
                    exports.push(...(isDefault && names.length === 0 ? ['default'] : names));
                    break;
                }
                const clause = stmt.namedChildren.find((c) => c.type === 'export_clause');
                if (clause) {
                    exports.push(...exportClauseNames(clause));
                    break;
                }
                if (isDefault) {
                    const value = field(stmt, 'value');
                    if (value?.type === 'class') {
                        const name = field(value, 'name')?.text ?? 'default';
                        classMembers(value, name, functions);
                        exports.push(name);
                    }
                    else if (value?.type === 'identifier') {
                        exports.push(value.text);
                    }
                    else {
                        const name = value ? field(value, 'name')?.text : undefined;
                        if (isFunctionValue(value))
                            functions.push(name ?? 'default');
                        exports.push(name ?? 'default');
                    }
                }
                break;
            }
            case 'comment':
                break;
            case 'expression_statement':
                otherStatements++;
                if (/^\s*['"]use (client|server)['"]/.test(stmt.text))
                    hints.add(`directive:${stmt.text.includes('client') ? 'use-client' : 'use-server'}`);
                break;
            default:
                otherStatements++;
                visitDeclaration(stmt, functions);
        }
    }
    // Whole-tree query: require(), import(), CommonJS exports — only when the text
    // can contain them (most ESM files don't, and the query isn't free on big files).
    const q = /\brequire\s*\(|\bimport\s*\(|\bexports\b|_export\(/.test(source) ? queryFor(grammar) : null;
    if (q) {
        for (const m of q.matches(root)) {
            const caps = {};
            for (const c of m.captures)
                caps[c.name] = c.node;
            if (caps.req && caps.src) {
                importDetails.push({ specifier: unquote(caps.src.text), isDynamic: false });
            }
            else if (caps.dyn) {
                importDetails.push({ specifier: unquote(caps.dyn.text), isDynamic: true });
            }
            else if (caps.eprop && (caps.mm || caps.eobj?.text === 'exports')) {
                // exports.foo = … / module.exports.foo = …
                exports.push(caps.eprop.text);
                if (isFunctionValue(caps.rhs))
                    functions.push(caps.eprop.text);
            }
            else if (caps.eobj?.text === 'module' && caps.eprop?.text === 'exports') {
                const rhs = caps.rhs;
                if (rhs?.type === 'object') {
                    for (const p of rhs.namedChildren) {
                        if (p.type === 'shorthand_property_identifier')
                            exports.push(p.text);
                        else if (p.type === 'pair' || p.type === 'method_definition') {
                            const k = (field(p, 'key') ?? field(p, 'name'))?.text;
                            if (k)
                                exports.push(stripQuotes(k));
                        }
                    }
                }
                else if (rhs?.type === 'identifier') {
                    exports.push(rhs.text);
                }
                else if (rhs) {
                    exports.push('default');
                }
            }
            else if (caps.defname) {
                const n = unquote(caps.defname.text);
                if (n !== '__esModule')
                    exports.push(n);
            }
            else if (caps.exportmap && /^_?_?export/.test(caps.exportfn?.text ?? '')) {
                // SWC/Babel helper: _export(exports, { name: function() { … } })
                for (const p of caps.exportmap.namedChildren) {
                    const k = field(p, 'key')?.text;
                    if (k)
                        exports.push(k);
                }
            }
        }
    }
    if (/^#!.*\bnode\b/.test(source))
        hints.add('shebang');
    if (grammar === 'tsx' &&
        (source.includes('</') || source.includes('/>')) &&
        root.descendantsOfType(['jsx_element', 'jsx_self_closing_element']).length > 0) {
        hints.add('jsx');
    }
    if (reexportCount > 0 && otherStatements === 0)
        hints.add('reexport-only');
    if (hasError(root))
        hints.add('syntax-error');
    const extracted = (0, regexExtract_1.finalizeExtracted)({ importDetails, exports, functions, hints: [...hints] }, 'js');
    extracted.strippedText = grammar === 'tsx' ? blankComments(root, source) : undefined;
    return extracted;
}
//# sourceMappingURL=treeSitterExtract.js.map