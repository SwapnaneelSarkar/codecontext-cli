# CodeContext

A CLI + web dashboard that scans a local codebase and writes a compact, AI-friendly `.ai-context/` index — per-file purposes and summaries, resolved imports, a dependency graph, and orientation docs — so coding agents (Claude Code, Cursor, …) understand a project faster with far fewer tokens than reading raw source.

See **[BRIEF.md](BRIEF.md)** for architecture and **[SPEC.md](SPEC.md)** for the output format.

## Features

- **Accurate parsing** — Tree-sitter AST for TS/JS/TSX (incl. class methods, re-exports, CommonJS), comment- and string-aware lexers for Python, Go and Dart.
- **Real dependency graph** — resolves imports for TS/JS (relative, `.js`→`.ts`, tsconfig `paths` + `extends`, workspace packages), Python (relative, absolute, package roots), Go (`go.mod` modules) and Dart (`package:` + relative). Type-only imports are excluded from cycle detection; cycles are reported as paths.
- **Fast & incremental** — parallel parsing on worker threads, a content-hash parse cache and an LLM summary cache: unchanged files are never re-parsed or re-summarized.
- **Cheap, robust LLM summaries** — Gemini (recommended), Ollama (local, free), Anthropic or OpenAI. Multi-file batching, minimal "thinking", automatic model failover, retries that honor rate-limit hints, and a cost report after every run.
- **Useful without an LLM** — role detection (component, route, hook, test, config, entry point, …) gives every file a meaningful purpose and summary even with `--skip-llm`.
- **Dashboard** — Next.js UI for browsing files, the graph and BM25 search.

## Quick Start

Requires Node.js 18+.

```bash
npm install
npm run build

# Parser-only pass (no LLM, no API key) — seconds even on large repos
node packages/cli/dist/index.js generate --skip-llm ./my-project
```

### LLM summaries with Gemini (recommended)

```bash
export GEMINI_API_KEY=...          # keep it in your shell profile / secret store — never commit it
node packages/cli/dist/index.js generate ./my-project
```

When `GEMINI_API_KEY` is set and `.codecontextrc.json` doesn't pin another provider, CodeContext uses **`gemini-3.5-flash-lite`**, with failover to `gemini-3.1-flash-lite` and then `gemini-3-flash-preview` if a model is overloaded. In our benchmark it was the best fit for this job: every file summarized, ~1–2 s per request, **$0.0006–$0.0012 per file** depending on file size (≈ **$0.60–$1.20 per 1,000 files**), zero thinking tokens. Re-runs only pay for files whose content changed.

Cost controls that are on by default:

| Lever | Effect |
|---|---|
| Minimal thinking (`thinkingLevel: minimal`, stepping down per model as needed) | No hidden reasoning tokens (billed as output) |
| Batching (`llm.batchSize` 8, `llm.batchChars` 48 000) | Small files share one request — fewer requests, shared instructions, friendlier to rate limits |
| Excerpting (`llm.maxInputChars` 12 000) | Long files send their head + every later declaration, not the whole body |
| Trivial-file skip (`llm.skipTrivial`) | Barrels and tiny files keep the parser summary |
| Summary cache | Unchanged files cost $0 on later runs |

**Free-tier keys** are limited to ~15 requests/minute *per model*. A rate-limited or overloaded model rests for the delay Google returns while requests go to the next model in the chain, then gets traffic back — so the three models' quotas are pooled. The run report shows `$0 billed` (with the list-price equivalent) when a free-tier quota is detected. Example: a 290-file Flutter app took 44 requests and ~3 minutes on a free-tier key.

Interactive runs show the estimated cost and ask before calling a paid API (`--yes` skips the prompt); `--dry-run` prints the plan and estimate without writing anything.

### Local LLM with Ollama (free)

```bash
brew install ollama && brew services start ollama
ollama pull codellama        # or any model; set llm.model accordingly
node packages/cli/dist/index.js generate ./my-project
```

CodeContext checks that Ollama is running and the model is pulled before starting, and falls back to parser summaries with a clear hint if not. Anthropic and OpenAI work too: set `llm.provider` and `ANTHROPIC_API_KEY` / `OPENAI_API_KEY`.

## CLI

```bash
codecontext init [path]                 # write .codecontextrc.json (Gemini if GEMINI_API_KEY is set, else Ollama)
codecontext generate [path]             # scan → parse → resolve → graph → summarize → write
  --skip-llm                            #   parser summaries only
  --dry-run                             #   plan + cost estimate, writes nothing
  --yes                                 #   don't ask before paid API calls
  --clear-cache                         #   ignore parse + LLM caches
  --concurrency <n>  --max-files <n>  --debug-llm
codecontext update [path]               # same pipeline, labelled as an incremental refresh
codecontext query "<question>" [--json] [-n 10]   # BM25 over paths, symbols, purposes, summaries
codecontext stats [path] [--json]       # coverage: languages, roles, import resolution, LLM coverage, cycles
codecontext test-llm [path]             # summarize one file, print timing / tokens / raw output
codecontext prompt                      # instruction block to paste into agent configs
codecontext dashboard [path]            # Next.js UI at http://localhost:3000
```

From the repo, run these as `node packages/cli/dist/index.js <command>`.

## Configuration (`.codecontextrc.json`)

```jsonc
{
  "version": 1,
  "exclude": ["fixtures/**"],             // gitignore-style; .gitignore files (nested too) and .codecontextignore also apply
  "llm": {
    "provider": "gemini",                 // gemini | ollama | anthropic | openai
    "model": "gemini-3.5-flash-lite",
    "fallbackModels": ["gemini-3.1-flash-lite", "gemini-3-flash-preview"],
    "maxConcurrency": 4,
    "batchSize": 8,
    "maxInputChars": 12000,
    "timeoutMs": 120000
  },
  "scan": { "maxFileSizeKb": 1024 }       // larger files are usually generated / minified
}
```

API keys are never read from this file — use environment variables (`GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`) or the `--*-api-key` flags.

## Generated Output

```
.ai-context/
├── CLAUDE.md            # orientation: purpose, entry points, frameworks, highest-impact files
├── CONTEXT.md           # key files, modules, cross-module deps, import cycles, DB/storage
├── index.json           # ProjectIndex: every FileContext + graph + stats
├── graph.json           # nodes (file/module/db/api) and edges (imports/calls/reads_from)
├── manifest.json        # per-file hashes, mtime, size
├── files/*.json         # one FileContext per source file (resolved imports, functions, tags)
└── cache/               # parse + summary caches (gitignore this)
```

## Performance & Accuracy

Measured on six real codebases (`generate --skip-llm`, Apple M4, median of 5 runs), before vs. after this rewrite:

| Corpus | Files | Cold run | Warm re-run | Local imports resolved | `index.json` |
|---|---:|---|---|---|---|
| Next.js `dist/` (JS) | 1,148 | 933 → **764 ms** | 903 → **238 ms** | 86% → 87% | 3.4 → **2.1 MB** |
| OpenAI SDK (TS) | 179 | 331 → **297 ms** | 331 → **125 ms** | 466 → **576 edges** (re-exports now counted) | 711 → **432 KB** |
| Python stdlib subset | 132 | 300 → 300 ms | 300 → **124 ms** | 0% → **100%** | 680 → **431 KB** |
| Gin (Go) | 92 | 226 → **170 ms** | 215 → **113 ms** | 0% → **88%** | 429 → **214 KB** |
| Flutter app (Dart) | 290 | 389 → **336 ms** | 373 → **153 ms** | 4% → **97%** | 1.7 → **1.0 MB** |
| This repo (monorepo) | 60 | 234 → 236 ms | 227 → **110 ms** | 51 → **90 edges** (aliases + workspaces) | 190 → **114 KB** |

False-positive framework/DB labels across these corpora: `raw_sql` 253 files → 0, `express` 49 files → 0 (none of them use either).

Other accuracy fixes: resolved paths are now persisted in `importRecords` (previously always `null`); commented-out code no longer produces imports or symbols; class methods are captured (`Class.method`); framework/DB signals come from imports instead of substring matches (no more `raw_sql` for the word "select" or `express` for `useRouter(`); deleted files are removed from `files/`.

## Project Structure

```
packages/
├── cli/        # codecontext binary: parser/, graph/, summarizer/, writer/, pipeline/, commands/
├── core/       # shared types (FileContext, ProjectIndex, …), config, BM25 search
└── dashboard/  # Next.js 14 UI (overview, graph, files, query)
```

## Development

```bash
npm run build                      # turbo: core → cli → dashboard
npm test                           # vitest (core + cli unit and integration tests)
cd packages/cli && npx vitest      # watch mode for the CLI
```

`pnpm` works as well; set `@codecontext/core` to `workspace:*` in `packages/cli` and `packages/dashboard` when using pnpm workspaces.
