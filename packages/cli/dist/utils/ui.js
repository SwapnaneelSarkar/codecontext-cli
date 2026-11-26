"use strict";
/**
 * Tiny terminal UI: colors + a stderr spinner/progress line. No dependencies
 * (chalk 5 / ora 8 are ESM-only and crash `require()` on Node < 20.19).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.sym = exports.c = void 0;
exports.formatMs = formatMs;
exports.formatCount = formatCount;
exports.formatBytes = formatBytes;
exports.formatTokens = formatTokens;
exports.bar = bar;
exports.createProgress = createProgress;
function colorEnabled(stream) {
    if ('NO_COLOR' in process.env)
        return false;
    const force = process.env.FORCE_COLOR;
    if (force !== undefined)
        return force !== '0' && force !== 'false';
    return !!stream.isTTY && process.env.TERM !== 'dumb';
}
const useColor = colorEnabled(process.stdout) || colorEnabled(process.stderr);
const wrap = (open, close) => (s) => useColor ? `\x1b[${open}m${s}\x1b[${close}m` : String(s);
exports.c = {
    bold: wrap(1, 22),
    dim: wrap(2, 22),
    red: wrap(31, 39),
    green: wrap(32, 39),
    yellow: wrap(33, 39),
    blue: wrap(34, 39),
    magenta: wrap(35, 39),
    cyan: wrap(36, 39),
    white: wrap(37, 39),
    gray: wrap(90, 39),
};
exports.sym = useColor
    ? { ok: exports.c.green('✔'), fail: exports.c.red('✖'), warn: exports.c.yellow('▲'), info: exports.c.cyan('ℹ'), arrow: exports.c.cyan('→') }
    : { ok: '[ok]', fail: '[error]', warn: '[warn]', info: '[info]', arrow: '->' };
function formatMs(ms) {
    if (ms < 1000)
        return `${Math.round(ms)}ms`;
    const s = ms / 1000;
    if (s < 59.5)
        return `${s.toFixed(s < 10 ? 1 : 0)}s`;
    const total = Math.round(s);
    const m = Math.floor(total / 60);
    if (m < 60)
        return `${m}m ${total % 60}s`;
    return `${Math.floor(m / 60)}h ${m % 60}m`;
}
function formatCount(n) {
    return n.toLocaleString('en-US');
}
function formatBytes(b) {
    if (b < 1024)
        return `${b} B`;
    if (b < 1024 * 1024)
        return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / 1024 / 1024).toFixed(1)} MB`;
}
/** ≈ tokens for code/markdown (chars / 4). */
function formatTokens(chars) {
    const t = chars / 4;
    if (t < 1000)
        return `${Math.round(t)}`;
    if (t < 1000000)
        return `${(t / 1000).toFixed(t < 10000 ? 1 : 0)}k`;
    return `${(t / 1000000).toFixed(1)}M`;
}
function bar(done, total, width = 20) {
    const ratio = total > 0 ? Math.min(1, done / total) : 0;
    const full = Math.round(ratio * width);
    return useColor
        ? exports.c.cyan('█'.repeat(full)) + exports.c.gray('░'.repeat(width - full))
        : `[${'#'.repeat(full)}${'.'.repeat(width - full)}]`;
}
const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
/**
 * Live status line on stderr. In a TTY it animates in place; otherwise it
 * prints status changes at most every few seconds so CI logs stay readable.
 */
function createProgress(initial, opts = {}) {
    const stream = process.stderr;
    const tty = !!stream.isTTY && process.env.TERM !== 'dumb' && !process.env.CI;
    let text = initial;
    let frame = 0;
    let timer = null;
    let lastPlain = 0;
    let lastPlainText = '';
    let active = true;
    const columns = () => Math.max(20, (stream.columns || 80) - 1);
    const truncate = (s) => {
        // Strip ANSI to measure, then cut the raw string conservatively.
        // eslint-disable-next-line no-control-regex
        const visible = s.replace(/\x1b\[[0-9;]*m/g, '');
        if (visible.length <= columns() - 2)
            return s;
        // eslint-disable-next-line no-control-regex
        return `${visible.slice(0, columns() - 3)}…`;
    };
    const clear = () => {
        if (tty)
            stream.write('\r\x1b[2K');
    };
    const render = () => {
        if (!tty || !active || opts.quiet)
            return;
        stream.write(`\r\x1b[2K${exports.c.cyan(FRAMES[frame])} ${truncate(text)}`);
    };
    const restoreCursor = () => {
        if (tty)
            stream.write('\x1b[?25h');
    };
    const onExit = () => {
        clear();
        restoreCursor();
    };
    if (tty && !opts.quiet) {
        stream.write('\x1b[?25l');
        process.once('exit', onExit);
        timer = setInterval(() => {
            frame = (frame + 1) % FRAMES.length;
            render();
        }, 80);
        timer.unref();
        render();
    }
    else if (!opts.quiet) {
        stream.write(`${initial}\n`);
        lastPlainText = initial;
        lastPlain = Date.now();
    }
    const end = (line) => {
        if (!active)
            return;
        active = false;
        if (timer)
            clearInterval(timer);
        clear();
        restoreCursor();
        process.removeListener('exit', onExit);
        if (line)
            stream.write(`${line}\n`);
    };
    return {
        update(next) {
            text = next;
            if (tty) {
                render();
                return;
            }
            if (opts.quiet)
                return;
            const stemOf = (s) => s.replace(/\s*(\[[#.]*\]|[\d,]+\/[\d,]+).*$/, '');
            const now = Date.now();
            if (stemOf(next) !== stemOf(lastPlainText) || now - lastPlain > 5000) {
                stream.write(`${next}\n`);
                lastPlain = now;
                lastPlainText = next;
            }
        },
        log(line) {
            clear();
            stream.write(`${line}\n`);
            render();
        },
        succeed: (t) => end(`${exports.sym.ok} ${t}`),
        fail: (t) => end(`${exports.sym.fail} ${t}`),
        warn(t) {
            this.log(`${exports.sym.warn} ${exports.c.yellow(t)}`);
        },
        info(t) {
            this.log(`${exports.sym.info} ${t}`);
        },
        stop: () => end(''),
    };
}
//# sourceMappingURL=ui.js.map