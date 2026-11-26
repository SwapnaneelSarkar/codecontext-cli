# CodeContext `.ai-context/` specification (v1)

This document describes the on-disk format produced by CodeContext so other tools can consume or extend it.

## Layout

| Path | Description |
|------|-------------|
| `.ai-context/index.json` | Master `ProjectIndex` (see below). |
| `.ai-context/graph.json` | `ProjectGraph` with `version`, `generatedAt`, `nodes`, `edges`. |
| `.ai-context/manifest.json` | `ContextManifest`: per-file `contentHash`, `summaryHash`, `mtimeMs`, `size`. |
| `.ai-context/files/<slug>.json` | One `FileContext` per source file (slug = hash prefix + safe path). Entries for deleted files are removed. |
| `.ai-context/CLAUDE.md` | Orientation doc: project purpose, entry points, frameworks, highest-impact files. |
| `.ai-context/CONTEXT.md` | Key files, modules, cross-module dependencies, import cycles, frameworks, DB/storage. |
| `.ai-context/.cursorrules.fragment` | Snippet for Cursor rules. |
| `.ai-context/cache/parse.json` | Parser cache (keyed by path; reused when mtime+size or content hash match). Safe to delete / gitignore. |
| `.ai-context/cache/summaries.json` | LLM summary cache (keyed by content hash + prompt version + provider + model). Safe to gitignore. |

## `ProjectIndex` (index.json)

- `schemaVersion` (string): `"1"`.
- `cliVersion` (string, optional): tool version that wrote the index.
- `parserVersion` (string, optional): extractor version; a change invalidates `cache/parse.json`.
- `projectName`, `generatedAt`, `totalFiles`, `languages`, `modules` (external dependencies, sorted).
- `files`: `FileContext[]`.
- `graph`: `ProjectGraph`.
- `warnings` (string[], optional): runtime import cycles, e.g. `Import cycle: a.ts → b.ts → a.ts`.
- `stats` (optional): `sourceBytes`, `localImports`, `resolvedImports`, `summaries { llm, cached, heuristic, failed, provider?, model? }`.

## `FileContext`

- `filePath`: POSIX path relative to scanned project root.
- `language`, `purpose` (one line), `summary` (2–3 sentences; LLM or parser-derived).
- `exports`, `functions` (class members as `Class.method`), `imports`, `dbAccess`, `apiUsage` (string arrays).
- `dependencies`: **external** packages/modules only (npm package, Python top-level module, Go module path, Dart package). Imports that resolve inside the project are not listed here.
- `importRecords` (optional): `{ specifier, resolvedPath, isDynamic, isTypeOnly?, names? }` per import. `resolvedPath` is the project file the import points to, or `null` for external / unresolved imports. `names` is set for Python `from x import a, b`.
- `tags` (optional): `role:<role>` from the parser (`test`, `config`, `types`, `barrel`, `entrypoint`, `cli`, `route`, `page`, `layout`, `component`, `hook`, `model`, `service`, `repository`, `controller`, `util`, `widget`, `screen`, `state`, `module`, …) plus LLM topic tags.
- `diagnostics` (optional): `parser:tree-sitter|regex|lexer`, `parse:syntax-error`, `parse:error`, and one LLM outcome: `llm:<provider>`, `llm:cached`, `llm:trivial`, `llm:skipped`, `llm:unavailable`, `llm:error`, `llm:parse-error`.
- Optional: `risks`, `entrypoints`, `relatedConcerns` (cloud LLMs), `contentHash` (sha256 of file content).

## `ProjectGraph`

- `version`: `"1"`.
- `generatedAt`: ISO-8601 string.
- `nodes`: `GraphNode[]` (`type`: `file` | `module` | `db` | `api`). File nodes carry `filePath` and `metadata.language`; look up the full `FileContext` in `ProjectIndex.files` by `filePath` (`metadata.file` is no longer written).
- `edges`: `GraphEdge[]` (`relation`: `imports` | `calls` | `writes_to` | `reads_from`). `imports` edges include type-only imports; cycle detection ignores them.
- `circularDependencyWarnings` (optional).

## Compatibility

- Bump `schemaVersion` and this document when breaking JSON shapes change.
- Parsers should ignore unknown fields for forward compatibility.
