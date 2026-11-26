"use strict";
/**
 * Lexer-lite helpers so regex extraction and heuristics ignore commented-out code.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.stripComments = stripComments;
exports.braceDepths = braceDepths;
exports.matchBracket = matchBracket;
exports.leadingDocComment = leadingDocComment;
const REGEX_PRECEDERS = new Set('(,=:[!&|?{};+-*%<>~^'.split(''));
const REGEX_KEYWORDS = new Set([
    'return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete',
    'void', 'throw', 'yield', 'await', 'instanceof',
]);
function isIdentStart(c) {
    return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36;
}
function isIdentPart(c) {
    return isIdentStart(c) || (c >= 48 && c <= 57);
}
const SPECIAL = {
    js: /[/'"`{}]/g,
    go: /[/'"`]/g,
    dart: /[/'"]/g,
    python: /['"#]/g,
};
function blankRun(s) {
    return s.replace(/[^\n]/g, ' ');
}
/** Is a `/` at `i` the start of a regex literal (vs. division)? Looks back past whitespace. */
function regexAllowedAt(src, i) {
    let k = i - 1;
    while (k >= 0 && (src[k] === ' ' || src[k] === '\t' || src[k] === '\n' || src[k] === '\r'))
        k--;
    if (k < 0)
        return true;
    const p = src[k];
    if (REGEX_PRECEDERS.has(p))
        return true;
    if (!isIdentPart(src.charCodeAt(k)))
        return false;
    let w = k;
    while (w >= 0 && isIdentPart(src.charCodeAt(w)))
        w--;
    return REGEX_KEYWORDS.has(src.slice(w + 1, k + 1));
}
/**
 * Replace comments with spaces (newlines kept, so offsets and line numbers are
 * stable). String literals are kept verbatim unless `blankStrings` is set,
 * because import specifiers live in them.
 */
function stripComments(src, style, opts = {}) {
    const n = src.length;
    const blankStrings = opts.blankStrings === true;
    const special = new RegExp(SPECIAL[style].source, 'g');
    const parts = [];
    /** Start of the pending verbatim segment */
    let last = 0;
    let i = 0;
    /** Brace depth at which each open `${` started (JS template literals). */
    const templateDepth = [];
    let braceDepth = 0;
    /** Emit src[from, to) blanked (keeps newlines). */
    const blankSpan = (from, to) => {
        if (from > last)
            parts.push(src.slice(last, from));
        parts.push(blankRun(src.slice(from, to)));
        last = to;
    };
    /** Scan template text from `i` to the closing backtick or a `${`. */
    const templateBody = () => {
        const start = i;
        while (i < n) {
            const ch = src.charCodeAt(i);
            if (ch === 92 /* \\ */) {
                i += 2;
                continue;
            }
            if (ch === 96 /* ` */)
                break;
            if (ch === 36 /* $ */ && src.charCodeAt(i + 1) === 123 /* { */)
                break;
            i++;
        }
        if (blankStrings && i > start)
            blankSpan(start, Math.min(i, n));
        if (i >= n)
            return;
        if (src.charCodeAt(i) === 96) {
            i++;
            return;
        }
        i += 2; // `${`
        braceDepth++;
        templateDepth.push(braceDepth);
    };
    while (i < n) {
        special.lastIndex = i;
        const m = special.exec(src);
        if (!m)
            break;
        i = m.index;
        const ch = src[i];
        const next = src[i + 1];
        // Line comments
        if ((ch === '/' && next === '/') || ch === '#') {
            let end = src.indexOf('\n', i);
            if (end < 0)
                end = n;
            blankSpan(i, end);
            i = end;
            continue;
        }
        // Block comments (Dart nests them). An unterminated `/*` is not a comment —
        // in practice it's text like `src/*.ts` inside JSX — so it must not eat the file.
        if (ch === '/' && next === '*') {
            let end = -1;
            if (style === 'dart') {
                let depth = 0;
                for (let k = i; k < n - 1; k++) {
                    if (src[k] === '/' && src[k + 1] === '*') {
                        depth++;
                        k++;
                    }
                    else if (src[k] === '*' && src[k + 1] === '/') {
                        k++;
                        if (--depth === 0) {
                            end = k + 1;
                            break;
                        }
                    }
                }
            }
            else {
                const close = src.indexOf('*/', i + 2);
                end = close < 0 ? -1 : close + 2;
            }
            if (end < 0) {
                i += 2;
                continue;
            }
            blankSpan(i, end);
            i = end;
            continue;
        }
        if (ch === '{') {
            braceDepth++;
            i++;
            continue;
        }
        if (ch === '}') {
            if (templateDepth.length && templateDepth[templateDepth.length - 1] === braceDepth) {
                // End of `${ … }` — resume the template literal.
                templateDepth.pop();
                braceDepth--;
                i++;
                templateBody();
                continue;
            }
            braceDepth--;
            i++;
            continue;
        }
        if (ch === '`' && style === 'js') {
            i++;
            templateBody();
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') {
            const triple = (style === 'python' || style === 'dart') && src.startsWith(ch.repeat(3), i);
            const prev = src[i - 1];
            // Go backticks and Dart r'…' have no escapes. Python raw strings still can't
            // end at an escaped quote (r'\'' is one string), so they keep escape skipping.
            const raw = ch === '`' || (style === 'dart' && (prev === 'r' || prev === 'R'));
            const close = triple ? ch.repeat(3) : ch;
            const contentStart = i + close.length;
            let k = contentStart;
            let end = -1;
            while (k < n) {
                const c = src.charCodeAt(k);
                if (!raw && c === 92) {
                    k += 2;
                    continue;
                }
                if (src.startsWith(close, k)) {
                    end = k;
                    break;
                }
                if (!triple && c === 10 && ch !== '`')
                    break;
                k++;
            }
            const contentEnd = end < 0 ? Math.min(k, n) : end;
            if (blankStrings && contentEnd > contentStart)
                blankSpan(contentStart, contentEnd);
            i = end < 0 ? contentEnd : end + close.length;
            continue;
        }
        // JS regex literals (so `/'/` or `/\/\//` can't open a fake string/comment)
        if (ch === '/' && style === 'js' && regexAllowedAt(src, i)) {
            let k = i + 1;
            let inClass = false;
            while (k < n && src.charCodeAt(k) !== 10) {
                const c = src[k];
                if (c === '\\') {
                    k += 2;
                    continue;
                }
                if (c === '[')
                    inClass = true;
                else if (c === ']')
                    inClass = false;
                else if (c === '/' && !inClass)
                    break;
                k++;
            }
            if (blankStrings && k > i + 1)
                blankSpan(i + 1, Math.min(k, n));
            i = k + 1;
            while (i < n && isIdentPart(src.charCodeAt(i)))
                i++;
            continue;
        }
        i++;
    }
    if (last === 0)
        return src;
    if (last < n)
        parts.push(src.slice(last));
    return parts.join('');
}
/**
 * Prefix brace depth for every offset of a comment/string-blanked source.
 */
function braceDepths(code) {
    const depth = new Int32Array(code.length + 1);
    let d = 0;
    for (let i = 0; i < code.length; i++) {
        depth[i] = d;
        const c = code.charCodeAt(i);
        if (c === 123)
            d++;
        else if (c === 125 && d > 0)
            d--;
    }
    depth[code.length] = d;
    return depth;
}
/** Index of the bracket matching the opener at `open` (or -1). */
function matchBracket(code, open) {
    const o = code[open];
    const c = o === '(' ? ')' : o === '{' ? '}' : o === '[' ? ']' : '>';
    let d = 0;
    for (let i = open; i < code.length; i++) {
        if (code[i] === o)
            d++;
        else if (code[i] === c && --d === 0)
            return i;
    }
    return -1;
}
const LICENSE_RE = /\b(copyright|license[ds]?|spdx|all rights reserved|eslint|prettier|tslint|@ts-|jshint|istanbul|@flow|@generated|auto-?generated|do not edit)\b/i;
function cleanDoc(text) {
    return text
        .replace(/^\s*\*+\s?/gm, '')
        .replace(/@\w+[^\n]*/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}
/**
 * Leading documentation comment of a file (license / lint pragmas skipped).
 */
function leadingDocComment(src, style) {
    let rest = src.replace(/^#![^\n]*\n/, '');
    rest = rest.replace(/^\s*(['"])use (strict|client|server)\1;?/, '');
    if (style === 'python') {
        const m = /^\s*(?:#[^\n]*\n\s*)*[rRuU]?("""|''')([\s\S]*?)\1/.exec(rest);
        if (m && !LICENSE_RE.test(m[2].slice(0, 200)))
            return truncateSentence(cleanDoc(m[2]));
        return '';
    }
    for (let guard = 0; guard < 8; guard++) {
        rest = rest.replace(/^\s+/, '');
        let body = null;
        let consumed = 0;
        const block = /^\/\*([\s\S]*?)\*\//.exec(rest);
        if (block) {
            body = block[1];
            consumed = block[0].length;
        }
        else {
            const lines = /^(?:\/\/[^\n]*(?:\n|$)\s*)+/.exec(rest);
            if (lines) {
                body = lines[0].replace(/^\s*\/\/\/?\s?/gm, '');
                consumed = lines[0].length;
            }
        }
        if (body === null)
            break;
        if (!LICENSE_RE.test(body)) {
            const text = cleanDoc(body);
            if (text.length >= 8)
                return truncateSentence(text);
        }
        rest = rest.slice(consumed);
    }
    return '';
}
function truncateSentence(text, max = 200) {
    if (text.length <= max)
        return text;
    const cut = text.slice(0, max);
    const dot = cut.lastIndexOf('. ');
    return dot > 60 ? cut.slice(0, dot + 1) : `${cut.trimEnd()}…`;
}
//# sourceMappingURL=sourceText.js.map