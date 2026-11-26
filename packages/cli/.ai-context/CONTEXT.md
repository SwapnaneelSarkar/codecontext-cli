# Project: cli

Generated: 2026-11-26T03:59:37.610Z | Files: 41 | Languages: TypeScript (40), JavaScript (1)

## Project Structure

- *(project root: 1 file)*
- `fixtures/` (2)
  - `fixtures/minimal/` (2)
- `src/` (37)
  - `src/parser/` (14)
  - `src/commands/` (9)
  - `src/utils/` (4)
  - `src/graph/` (2)
  - *(2 files directly in `src/`)*
  - `src/summarizer/` (2)
  - `src/writer/` (2)
  - `src/config/` (1)
  - `src/pipeline/` (1)
- `test/` (1)
  - `test/integration/` (1)

## Modules

- **src/parser/** — 14 TypeScript files — 5 tests.
- **src/commands/** — 9 TypeScript files — 9 CLI files.
- **src/utils/** — 4 TypeScript files — 4 utility files.
- **fixtures/minimal/** — 2 TypeScript files.
- **src/graph/** — 2 TypeScript files — 1 test.
- **src/** — 2 TypeScript files — 1 CLI file, 1 test.
- **src/summarizer/** — 2 TypeScript files — 1 test.
- **src/writer/** — 2 TypeScript files.
- **src/config/** — 1 TypeScript file.
- **src/pipeline/** — 1 TypeScript file.
- **test/integration/** — 1 TypeScript file — 1 test.
- **vitest.config.cjs/** — 1 JavaScript file — 1 config.

## Key Files

### `src/utils/ui.ts`

*util* · imported by 7 files · 8 functions · 9 exports

- **Purpose:** Provides a lightweight terminal UI for progress tracking and formatted console output.
- **What it does:** Contains color-coded logging helpers, progress bar rendering, and a spinner-based progress indicator. It handles TTY detection to toggle between animated and plain text output.
- **Exports:** `c`, `sym`, `formatMs`, `formatCount`, `formatBytes`, `formatTokens`, `bar`, `Progress`, `createProgress`
- **Functions:** `colorEnabled`, `wrap`

### `src/utils/projectRoot.ts`

*util* · imported by 7 files · 2 functions · 2 exports

- **Purpose:** Resolves the project root directory from CLI arguments or the current working directory.
- **What it does:** Provides projectDirOption to extract path arguments and resolveProjectRoot to determine the absolute path of the project. It prioritizes explicit flags over the current working directory.
- **Exports:** `projectDirOption`, `resolveProjectRoot`

### `src/parser/astParser.ts`

imported by 6 files · 11 functions · 7 exports

- **Purpose:** Parses project source files into AST contexts, supporting caching and parallel worker threads.
- **What it does:** Implements functions like parseFileContent, parseProjectFiles, and clearParseCache to extract symbols, language info, and metadata from source files. Performs file I/O, utilizes a local file cache, and coordinates worker threads for parallel parsing.
- **Exports:** `PARSER_VERSION`, `parseFileContent`, `clearParseCache`, `ParseResult`, `failedContext`, `parseProjectFiles`, `parseFilesAST`
- **Functions:** `commentStyle`, `extract`, `parseCachePath`, `loadParseCache`, `clone`, `parseMany`

### `src/parser/regexExtract.ts`

imported by 5 files · 13 functions · 11 exports

- **Purpose:** Extracts imports, exports, functions, and metadata from source code using regular expressions.
- **What it does:** This module provides regex-based lexing and extraction utilities for JavaScript, TypeScript, Python, Go, and Dart files. It uses helper functions like npmPackageName, pythonTopModule, goModuleKey, and dartDependencyKey to normalize dependencies, and extractJsTsLike, extractPython, extractGo, and extractDart to perform language-specific parsing on comment-stripped text.
- **Exports:** `ImportDetail`, `Extracted`, `npmPackageName`, `pythonTopModule`, `goModuleKey`, `dartDependencyKey`, `finalizeExtracted`, `extractJsTsLike`, `extractPython`, `extractGo`, `extractDart`
- **Functions:** `dependencyOf`, `views`, `allMatches`, `clauseNames`

### `src/parser/sourceText.ts`

imported by 5 files · 10 functions · 6 exports

- **Purpose:** Provides lexer-lite helper functions to strip comments and handle brackets in source code text.
- **What it does:** Implements functions such as stripComments, braceDepths, matchBracket, and leadingDocComment to analyze and clean various programming language source texts without external I/O.
- **Exports:** `CommentStyle`, `StripOptions`, `stripComments`, `braceDepths`, `matchBracket`, `leadingDocComment`
- **Functions:** `isIdentStart`, `isIdentPart`, `blankRun`, `regexAllowedAt`, `cleanDoc`, `truncateSentence`

### `src/parser/fileScanner.ts`

imported by 5 files · 6 functions · 6 exports

- **Purpose:** Recursively scan a project directory to discover valid source files and ignore patterns.
- **What it does:** The module exports scanProject and scanFiles to traverse directory trees while respecting .gitignore, .codecontextignore, and custom inclusion/exclusion rules. It performs synchronous file system I/O using the node:fs and node:path modules and utilizes the ignore library.
- **Exports:** `ScanOptions`, `ScannedFile`, `ScanResult`, `shouldHardExclude`, `scanProject`, `scanFiles`
- **Functions:** `readIgnoreFile`, `isSourceFile`, `ignoredBy`

### `src/summarizer/llmSummarizer.ts`

imported by 4 files · 57 functions · 34 exports

- **Purpose:** Implements LLM-based file summarization using multiple providers and caching.
- **What it does:** This module provides configuration, caching, prompting, and invocation logic for summarizing codebases using Ollama, Anthropic, OpenAI, or Gemini. It handles token usage tracking, batch planning, failover mechanisms, and network calls to LLM APIs with local disk caching.
- **Exports:** `Provider`, `priceFor`, `SummarizeOptions`, `TokenUsage`, `SummarizeStats`, `mergeDiagnostics`, `clearSummaryCache`, `resolveProvider`, `resolveModel`, `apiKeyEnvVar`, `resolveApiKey`, `OllamaProbe`, …
- **Functions:** `cachePath`, `loadCache`, `saveCache`, `cacheKey`, `getJson`, `versionAtLeast`, `listForPrompt`, `fileBlock`, `asStringArray`, `clean`, …

### `src/parser/dependencyMapper.ts`

imported by 4 files · 22 functions · 4 exports

- **Purpose:** Maps file dependencies across multiple programming languages within a project workspace.
- **What it does:** This module uses the ProjectResolver class and the mapDependencies function to resolve local and external imports for TypeScript, JavaScript, Python, Go, and Dart files. It reads configuration files and workspaces from disk to accurately map source files and handle path aliases.
- **Exports:** `ResolvedForFile`, `DependencyMap`, `ResolveStats`, `mapDependencies`
- **Functions:** `parentDir`, `readJsonc`, `collectStrings`, `distToSrc`, `ProjectResolver.abs`, `ProjectResolver.addWorkspacePackage`, `ProjectResolver.addGoModule`, `ProjectResolver.addDartPackage`, `ProjectResolver.probeJs`, `ProjectResolver.loadTsconfig`, …

### `src/commands/generateUi.ts`

*cli* · imported by 2 files · 6 functions · 2 exports

- **Purpose:** Provides interactive UI feedback and reporting for code generation pipeline operations.
- **What it does:** Defines printReport, printDryRun, and runGenerateWithUi to render progress bars, phase timings, cost estimates, and final summary statistics to stderr. Interacts with standard input/output streams for user confirmation prompts and writes progress updates during pipeline execution.
- **Exports:** `printReport`, `runGenerateWithUi`
- **Functions:** `confirm`, `pct`, `makeEta`, `printDryRun`

### `src/commands/query.ts`

*cli* · imported by 2 files · 2 functions · 2 exports

- **Purpose:** Searches and ranks generated project context files using BM25 queries.
- **What it does:** Implements loadIndex to read project index data and queryCommand to rank files based on queries using rankFilesByQuery. Side effects include reading index files from disk, writing search results to stdout, and exiting the process if the index is missing or malformed.
- **Exports:** `loadIndex`, `queryCommand`

### `src/parser/treeSitterExtract.ts`

imported by 3 files · 15 functions · 2 exports

- **Purpose:** Extracts TS/JS AST using tree-sitter bindings for optional structural analysis.
- **What it does:** This module provides tree-sitter parsing capabilities for TypeScript and JavaScript files, including comment stripping, query matching, and AST-based extraction. It safely falls back to null if native bindings or grammars are missing, avoiding fatal runtime errors. Global state is used to cache loaded parsers and queries.
- **Exports:** `treeSitterAvailable`, `extractTsJsTree`
- **Functions:** `load`, `parserFor`, `queryFor`, `parse`, `blankComments`, `unquote`, `stripQuotes`, `hasError`, `field`, `isFunctionValue`, …

### `src/config/loadConfig.ts`

imported by 3 files · 4 functions · 2 exports

- **Purpose:** Load and merge project configuration files for CodeContext.
- **What it does:** Provides loadProjectConfig and defaultConfigForEnv to read configuration from disk, apply deep merging, and fallback to Gemini or Ollama depending on environment variables. Reads from the file system using fs.
- **Exports:** `defaultConfigForEnv`, `loadProjectConfig`
- **Functions:** `hasGeminiKey`, `deepMerge`

### `src/commands/dashboard.ts`

*cli* · imported by 1 file · 4 functions · 1 exports

- **Purpose:** Starts the Next.js dashboard for visualizing .ai-context project metadata.
- **What it does:** Implements the dashboardCommand using Commander, resolving the dashboard directory from workspace roots or package paths and spawning the Next.js process with project environment variables. Side effects include spawning child processes, opening URLs in the browser via execSync, writing to console, and exiting the process.
- **Exports:** `dashboardCommand`
- **Functions:** `findWorkspaceRoot`, `resolveDashboardDir`, `openUrl`

### `src/utils/hash.ts`

*util* · imported by 3 files · 2 functions · 2 exports

- **Purpose:** Provides utility functions for generating consistent file hashes and slugs.
- **What it does:** Exports sha256Hex for cryptographic hashing and fileJsonSlug for creating filesystem-safe identifiers based on file paths. These are used to uniquely identify files in the context cache.
- **Exports:** `sha256Hex`, `fileJsonSlug`

### `src/commands/generate.ts`

*cli* · imported by 1 file · 2 functions · 1 exports

- **Purpose:** Implements the generate CLI command to scan the codebase and create AI-friendly context files.
- **What it does:** Defines the generateCommand using Commander with options for dry-running, skipping LLMs, limiting files, and specifying concurrency and API keys. Delegates execution to runGenerateWithUi after resolving the target project directory. Side effects include command option parsing and invoking the generation pipeline UI.
- **Exports:** `generateCommand`
- **Functions:** `intArg`

## Dependencies & Relationships

- **src/commands/** → **src/utils/** (13 imports)
- **src/** → **src/commands/** (8 imports)
- **src/** → **src/parser/** (6 imports)
- **src/pipeline/** → **src/parser/** (3 imports)
- **src/** → **src/utils/** (2 imports)
- **src/commands/** → **src/config/** (2 imports)
- **src/pipeline/** → **src/writer/** (2 imports)
- **src/summarizer/** → **src/parser/** (2 imports)
- **src/writer/** → **src/utils/** (2 imports)
- **src/** → **src/summarizer/** (1 import)
- **src/commands/** → **src/pipeline/** (1 import)
- **src/commands/** → **src/summarizer/** (1 import)
- **src/graph/** → **src/parser/** (1 import)
- **src/parser/** → **src/utils/** (1 import)
- **src/pipeline/** → **src/graph/** (1 import)
- **src/pipeline/** → **src/config/** (1 import)
- **src/pipeline/** → **src/summarizer/** (1 import)
- **src/summarizer/** → **src/utils/** (1 import)
- **src/writer/** → **src/parser/** (1 import)

## Frameworks & Patterns

- llm:anthropic (1 file)
- llm:openai (1 file)

## External Dependencies

- path (18)
- fs (16)
- @codecontext/core (12)
- commander (9)
- vitest (9)
- os (5)
- child_process (2)
- worker_threads (2)
- @anthropic-ai/sdk (1)
- crypto (1)
- ignore (1)
- openai (1)
- readline (1)
- tree-sitter (1)
- tree-sitter-typescript (1)

## Database & Storage

- prisma (1 file)
- raw_sql (1 file)
