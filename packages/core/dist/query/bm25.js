"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.tokenize = tokenize;
exports.rankFilesByQuery = rankFilesByQuery;
const K1 = 1.2;
const B = 0.75;
const STOPWORDS = new Set([
    'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'can', 'do', 'does', 'for',
    'from', 'how', 'i', 'in', 'is', 'it', 'its', 'of', 'on', 'or', 'the', 'this',
    'that', 'to', 'what', 'when', 'where', 'which', 'who', 'why', 'with',
]);
function stem(t) {
    if (t.length > 4 && t.endsWith('ies'))
        return `${t.slice(0, -3)}y`;
    if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss') && !t.endsWith('us')) {
        return t.slice(0, -1);
    }
    return t;
}
/**
 * Split text into search terms. Identifiers are split on camelCase, snake_case,
 * kebab-case, dots and slashes (`getUserById` → get, user, by, id), and the whole
 * identifier is kept too so exact symbol queries still rank first.
 */
function tokenize(text) {
    const out = [];
    for (const raw of text.split(/[^A-Za-z0-9_$]+/)) {
        if (!raw)
            continue;
        const parts = raw
            .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
            .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
            .split(/[\s_$]+/)
            .map((p) => p.toLowerCase())
            .filter((p) => p.length > 1 && !STOPWORDS.has(p));
        for (const p of parts)
            out.push(stem(p));
        const whole = raw.toLowerCase();
        if (parts.length > 1 && whole.length > 2)
            out.push(whole);
    }
    return out;
}
/** Field weights: a hit in a path, export or function name beats a hit in prose. */
function buildDoc(f) {
    const tf = new Map();
    let len = 0;
    const add = (text, weight) => {
        if (!text)
            return;
        for (const t of tokenize(text)) {
            tf.set(t, (tf.get(t) ?? 0) + weight);
            len += weight;
        }
    };
    add(f.filePath, 3);
    add(f.purpose, 2);
    add(f.summary, 1);
    add(f.exports.join(' '), 3);
    add(f.functions.join(' '), 1);
    add((f.tags ?? []).join(' '), 2);
    add([...f.apiUsage, ...f.dbAccess].join(' '), 1);
    add(f.imports.join(' '), 1);
    return { tf, len };
}
function snippetFor(f) {
    const parts = [f.purpose, f.summary].filter((s, i, arr) => s && arr.indexOf(s) === i);
    const text = parts.join(' — ');
    return text.length > 240 ? `${text.slice(0, 237)}...` : text;
}
/**
 * BM25 ranking over file contexts (shared by CLI `query` and the dashboard).
 */
function rankFilesByQuery(query, files, topK = 15) {
    const qTerms = [...new Set(tokenize(query))];
    if (qTerms.length === 0 || files.length === 0)
        return [];
    const docs = files.map(buildDoc);
    const N = docs.length;
    const avgdl = docs.reduce((a, d) => a + d.len, 0) / N || 1;
    const idf = new Map();
    for (const term of qTerms) {
        let df = 0;
        for (const d of docs)
            if (d.tf.has(term))
                df++;
        if (df > 0)
            idf.set(term, Math.log(1 + (N - df + 0.5) / (df + 0.5)));
    }
    if (idf.size === 0)
        return [];
    const scores = [];
    for (let i = 0; i < N; i++) {
        const d = docs[i];
        const norm = K1 * (1 - B + B * (d.len / avgdl));
        let score = 0;
        let matched = 0;
        for (const [term, w] of idf) {
            const f = d.tf.get(term);
            if (!f)
                continue;
            matched++;
            score += w * ((f * (K1 + 1)) / (f + norm));
        }
        if (score <= 0)
            continue;
        // Reward covering more of the query (multi-term questions).
        score *= 1 + (matched - 1) / qTerms.length;
        scores.push({
            filePath: files[i].filePath,
            score,
            summary: files[i].summary,
            snippet: snippetFor(files[i]),
        });
    }
    return scores.sort((a, b) => b.score - a.score).slice(0, topK);
}
//# sourceMappingURL=bm25.js.map