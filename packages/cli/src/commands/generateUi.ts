import * as path from 'path';
import * as readline from 'readline';
import { runGenerate, type GenerateResult, type Phase, type RunGenerateOptions } from '../pipeline/runGenerate';
import { bar, c, createProgress, formatBytes, formatCount, formatMs, formatTokens, sym } from '../utils/ui';

const PHASE_LABEL: Record<Phase, string> = {
  scan: 'Scanning files',
  parse: 'Parsing',
  resolve: 'Resolving imports',
  graph: 'Building graph',
  llm: 'Summarizing',
  write: 'Writing .ai-context',
};

function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY || !process.stderr.isTTY) return Promise.resolve(true);
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(!/^n(o)?$/i.test(answer.trim()));
    });
  });
}

function pct(n: number, d: number): string {
  return d > 0 ? `${((100 * n) / d).toFixed(1)}%` : '—';
}

/** Throughput-based ETA that ignores cache hits (they'd make it wildly optimistic). */
function makeEta() {
  const start = Date.now();
  let real = 0;
  return (done: number, total: number, fromCache: boolean): string => {
    if (!fromCache) real++;
    const elapsed = Date.now() - start;
    if (real < 2 || elapsed < 1500) return '';
    const perFile = elapsed / real;
    const left = Math.max(0, total - done) * perFile;
    return ` · ETA ${formatMs(left)}`;
  };
}

export function printReport(r: GenerateResult, label: string): void {
  const out: string[] = [];
  const row = (k: string, v: string) => out.push(`  ${c.gray(k.padEnd(10))} ${v}`);

  row('Files', `${formatCount(r.files)} ${c.gray(`(${r.languages.map(([l, n]) => `${l} ${formatCount(n)}`).join(' · ')})`)}`);
  if (r.parseReused > 0) {
    row('Parse', `${formatCount(r.files - r.parseReused)} parsed · ${formatCount(r.parseReused)} unchanged (cached)`);
  }
  row(
    'Imports',
    r.imports.local
      ? `${formatCount(r.imports.resolved)}/${formatCount(r.imports.local)} local imports resolved ${c.gray(`(${pct(r.imports.resolved, r.imports.local)})`)}`
      : c.gray('no local imports')
  );
  row(
    'Graph',
    `${formatCount(r.graph.edges)} import edges${
      r.graph.cycles.length ? ` · ${c.yellow(`${r.graph.cycles.length} import cycle${r.graph.cycles.length === 1 ? '' : 's'}`)}` : ''
    }`
  );

  const s = r.summaries;
  if (s.mode === 'llm') {
    const parts = [
      s.llm ? `${formatCount(s.llm)} new` : '',
      s.cached ? `${formatCount(s.cached)} cached` : '',
      s.trivial ? `${formatCount(s.trivial)} trivial (parser)` : '',
      s.failed ? c.yellow(`${formatCount(s.failed)} failed`) : '',
      s.skipped ? c.yellow(`${formatCount(s.skipped)} skipped`) : '',
    ].filter(Boolean);
    const used = Object.keys(s.modelsUsed);
    const via = used.length > 1 || (used.length === 1 && used[0] !== s.model)
      ? used.map((m) => `${m} ×${s.modelsUsed[m]}`).join(', ')
      : s.model;
    row('Summaries', `${parts.join(' · ')} ${c.gray(`(${s.provider}/${via})`)}`);
    if (s.usage.requests > 0 && s.provider !== 'ollama') {
      const u = s.usage;
      const money = (v: number) => `$${v < 0.01 ? v.toFixed(4) : v.toFixed(2)}`;
      const cost = !s.costUsd
        ? ''
        : s.freeTier
          ? ` · $0 billed ${c.gray(`(free-tier key; ${money(s.costUsd.value)} at list price)`)}`
          : ` · ${s.costUsd.estimated ? '≈ ' : ''}${money(s.costUsd.value)} ${c.gray(s.costUsd.estimated ? '(generic rate)' : '(list price)')}`;
      row(
        'Usage',
        `${formatCount(u.requests)} requests · ${formatCount(u.inputTokens)} in / ${formatCount(u.outputTokens + u.thinkingTokens)} out tokens${cost}`
      );
    }
    if (s.failed && s.lastError) row('', c.gray(`last error: ${s.lastError.slice(0, 120)}`));
  } else {
    const why =
      s.mode === 'skipped' ? '--skip-llm' : s.mode === 'declined' ? 'declined' : s.aborted ?? 'LLM unavailable';
    row('Summaries', `parser-only ${c.gray(`(${why})`)}`);
  }

  if (r.write) {
    const ctxChars = r.write.contextMdBytes + r.write.claudeMdBytes;
    const ratio = ctxChars > 0 ? r.sourceBytes / ctxChars : 0;
    row(
      'Context',
      `CLAUDE.md + CONTEXT.md ≈ ${formatTokens(ctxChars)} tokens vs ≈ ${formatTokens(r.sourceBytes)} raw source${
        ratio >= 1.5 ? c.green(` (${ratio.toFixed(0)}× smaller)`) : ''
      } · index.json ${formatBytes(r.write.indexBytes)}`
    );
    if (r.write.staleRemoved) row('', c.gray(`removed ${r.write.staleRemoved} stale file entr${r.write.staleRemoved === 1 ? 'y' : 'ies'}`));
  }
  const t = r.timings;
  row(
    'Time',
    (['scan', 'parse', 'resolve', 'graph', 'llm', 'write'] as Phase[])
      .filter((p) => (t[p] ?? 0) >= 1)
      .map((p) => `${p} ${formatMs(t[p]!)}`)
      .join(c.gray(' · '))
  );

  process.stderr.write(`${sym.ok} ${c.bold(label)} in ${formatMs(r.totalMs)}\n\n${out.join('\n')}\n\n`);
  if (r.graph.cycles.length) {
    process.stderr.write(`  ${c.gray('cycles:')}  ${r.graph.cycles.slice(0, 3).map((x) => x.replace(/^Import cycle: /, '')).join('\n           ')}${r.graph.cycles.length > 3 ? c.gray(`\n           … run \`codecontext stats\` for all`) : ''}\n\n`);
  }
  process.stderr.write(`  ${sym.arrow} ${path.join(r.contextDir, 'CLAUDE.md')}\n  ${sym.arrow} ${path.join(r.contextDir, 'CONTEXT.md')}\n\n`);
}

function printDryRun(r: GenerateResult): void {
  const d = r.dryRun!;
  const lines = [
    `${sym.info} ${c.bold('Dry run')} — nothing written, no API calls (${formatMs(r.totalMs)})`,
    '',
    `  ${c.gray('Files'.padEnd(10))} ${formatCount(r.files)} (${r.languages.map(([l, n]) => `${l} ${n}`).join(' · ')})`,
    `  ${c.gray('Imports'.padEnd(10))} ${formatCount(r.imports.resolved)}/${formatCount(r.imports.local)} local imports resolved (${pct(r.imports.resolved, r.imports.local)})`,
    `  ${c.gray('LLM'.padEnd(10))} ${d.provider}/${d.model}: ${formatCount(d.plan.todo)} to summarize in ${formatCount(d.plan.requests)} request(s) · ${formatCount(d.plan.cached)} cached · ${formatCount(d.plan.trivial)} trivial`,
    `  ${c.gray('Input'.padEnd(10))} ≈ ${formatTokens(d.plan.inputChars)} tokens`,
  ];
  if (d.cost) {
    lines.push(
      `  ${c.gray('Est. cost'.padEnd(10))} $${d.cost.low.toFixed(2)} – $${d.cost.high.toFixed(2)} ${c.gray(
        d.cost.knownPrice ? `(${d.model} list price)` : '(generic rate — model not in price table)'
      )}`
    );
  } else {
    lines.push(`  ${c.gray('Est. cost'.padEnd(10))} $0 (local Ollama)`);
  }
  process.stderr.write(`${lines.join('\n')}\n\n`);
}

export async function runGenerateWithUi(
  opts: Omit<RunGenerateOptions, 'onProgress' | 'onNotice' | 'confirmCost'>,
  label: { start: string; done: string; failed: string }
): Promise<void> {
  let progress = createProgress(`${label.start}…`);
  let eta = makeEta();
  let current: Phase | null = null;

  try {
    const result = await runGenerate({
      ...opts,
      onNotice: (level, msg) => (level === 'warn' ? progress.warn(msg) : progress.info(msg)),
      confirmCost: async (est) => {
        progress.stop();
        const ok = await confirm(
          `${sym.info} Summarize ${formatCount(est.files)} files with ${est.provider}/${est.model} in ${formatCount(
            est.requests
          )} request(s) (≈ ${formatTokens(est.approxTokens * 4)} input tokens, est. $${est.low.toFixed(2)}–$${est.high.toFixed(2)})? ${c.gray('[Y/n] ')}`
        );
        progress = createProgress(ok ? `${PHASE_LABEL.llm}…` : `${PHASE_LABEL.write}…`);
        return ok;
      },
      onProgress: (phase, d) => {
        if (phase !== current) {
          current = phase;
          if (phase === 'llm') eta = makeEta();
        }
        const base = PHASE_LABEL[phase];
        if (d?.total && d.done !== undefined) {
          const tail = phase === 'llm' ? eta(d.done, d.total, d.fromCache === true) : '';
          const file = d.file ? c.gray(` ${d.file}`) : '';
          progress.update(`${base} ${bar(d.done, d.total)} ${formatCount(d.done)}/${formatCount(d.total)}${tail}${file}`);
        } else {
          progress.update(`${base}…`);
        }
      },
    });
    progress.stop();
    if (result.dryRun) printDryRun(result);
    else printReport(result, label.done);
  } catch (error) {
    progress.fail(c.red(label.failed));
    process.stderr.write(`  ${c.red(error instanceof Error ? error.message : String(error))}\n`);
    if (opts.debugLlm && error instanceof Error && error.stack) process.stderr.write(`${c.gray(error.stack)}\n`);
    process.exit(1);
  }
}
