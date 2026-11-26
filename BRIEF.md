# CodeContext — Project Brief

## What it is

**CodeContext** (`codecontext-cli`) is a developer tool that **indexes a local codebase** and writes a standardized **`.ai-context/`** bundle: per-file summaries, import/export metadata, a dependency graph, and agent-oriented markdown fragments. The goal is to help AI coding assistants understand a project **faster and with fewer tokens** than dumping raw source files.

Version: **0.1.0** (MIT). Monorepo managed with **Turborepo** and npm/pnpm workspaces.

## Problem it solves

Large repos are expensive for LLM context windows. CodeContext pre-computes:

- What each file does (purpose, summary, exports, functions)
- How files connect (imports, DB/API hints, circular dependency warnings)
- Searchable indexes (BM25 query over summaries)

Consumers read a small, stable JSON/Markdown surface instead of re-parsing the whole tree on every session.

## Architecture

```mermaid
flowchart LR
  subgraph cli [CLI packages/cli]
    scan[fileScanner]
    parse[astParser + regex]
    deps[dependencyMapper]
    graph[graphBuilder]
    llm[llmSummarizer]
    write[contextWriter]
  end
  subgraph output [.ai-context/]
    index[index.json]
    g[graph.json]
    files[files/*.json]
    md[CONTEXT.md / CLAUDE.md]
  end
  subgraph dash [Dashboard packages/dashboard]
    ui[Next.js UI]
    api["/api/context"]
  end
  scan --> parse --> deps --> graph
  parse --> llm --> write
  graph --> write
  write --> output
  output --> api --> ui
```

| Package | Role |
|---------|------|
| [`packages/cli`](packages/cli) | `codecontext` binary — scan, parse, summarize, write context |
| [`packages/core`](packages/core) | Shared types (`FileContext`, `ProjectIndex`, `ProjectGraph`) |
| [`packages/dashboard`](packages/dashboard) | Next.js 14 UI: overview, graph, file browser, BM25 query |

## CLI workflow

Commands ([`packages/cli/src/index.ts`](packages/cli/src/index.ts)):

| Command | Purpose |
|---------|---------|
| `init` | Bootstrap `.codecontextrc.json` |
| `generate` | Full pipeline: scan → AST/regex parse → deps → graph → LLM summaries → write `.ai-context/` |
| `update` | Incremental refresh (uses `manifest.json` content hashes) |
| `query` | Search generated summaries |
| `stats` | Project/index statistics |
| `dashboard` | Start Next.js dashboard with `CODECONTEXT_PROJECT_ROOT` |
| `prompt` | Print agent instruction block |
| `test-llm` | Verify LLM provider connectivity |

**Generate pipeline** ([`packages/cli/src/pipeline/runGenerate.ts`](packages/cli/src/pipeline/runGenerate.ts)): `scanProject` → `parseProjectFiles` (parse cache + worker threads) → `mapDependencies` → `buildDependencyGraph` → optional `summarizeFiles` → `writeContext`. Every phase is timed and reported.

**Parsing**: **Tree-sitter** AST for TS/JS/TSX; comment/string-aware lexers for Python, Go and Dart; regex fallback when the native grammar can't load. Honors nested `.gitignore`, `.codecontextignore` and config `include`/`exclude`; skips files over `scan.maxFileSizeKb`.

**Resolution**: imports are resolved against the scanned file set — tsconfig `paths`/`extends`, workspace packages and `.js`→`.ts` for TS/JS; package roots for Python; `go.mod` modules; Dart `package:` URIs. Resolved paths are stored per import.

**Summarization**: **Gemini** (`gemini-3.5-flash-lite` by default when `GEMINI_API_KEY` is set), **Ollama** (local), **Anthropic** or **OpenAI**. Cloud requests are batched (several files per request), use minimal thinking, retry on 429/503 with server-provided delays and fail over to a fallback model; a circuit breaker stops after repeated provider errors. `--skip-llm` uses parser summaries.

## Output format

Documented in [`SPEC.md`](SPEC.md). Key artifacts under `.ai-context/`:

- `index.json` — master `ProjectIndex` (files + embedded graph)
- `graph.json` — nodes (`file` / `module` / `db` / `api`) and edges (`imports`, `calls`, etc.)
- `manifest.json` — per-file hashes for incremental updates
- `files/<slug>.json` — one `FileContext` per source file
- `CONTEXT.md`, `CLAUDE.md`, `.cursorrules.fragment` — human/agent-readable snippets
- `cache/parse.json` (parse cache) and `cache/summaries.json` (LLM cache)

## Dashboard

After `codecontext dashboard --dir <project>`, browse at `http://localhost:3000`:

- Overview stats
- Interactive dependency graph (React Flow)
- File browser and BM25 query UI

Reads `.ai-context/index.json` through `/api/context` when `CODECONTEXT_PROJECT_ROOT` is set.

## Tech stack

- **Language**: TypeScript (Node 18+)
- **CLI**: Commander, dependency-free terminal UI
- **LLM**: Gemini REST API, Ollama, Anthropic SDK, OpenAI SDK (SDKs are loaded lazily)
- **Parsing**: Tree-sitter (TS/JS) + lexer-based extractors (Python, Go, Dart)
- **Dashboard**: Next.js 14, React 18, Tailwind, React Flow
- **Build/test**: Turborepo, Vitest (CLI)

## Current maturity

v0.1.0 is functional end to end: accurate multi-language extraction and import resolution, incremental runs, batched/cached LLM summaries with cost reporting, and unit + integration tests. Open areas: deeper Tree-sitter coverage for non-JS languages, dashboard live-reload, and per-symbol (rather than per-file) context.

## One-line pitch

**CodeContext turns your repo into a compact, queryable `.ai-context/` index so AI agents can navigate your codebase without reading every file raw.**
