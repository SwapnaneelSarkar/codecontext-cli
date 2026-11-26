import * as fs from 'fs';
import * as path from 'path';
import {
  FileContext,
  ProjectGraph,
  ProjectIndex,
  SCHEMA_VERSION,
  type ContextManifest,
  type IndexStats,
} from '@codecontext/core';
import { fileJsonSlug, sha256Hex } from '../utils/hash';
import { getCliVersion } from '../utils/cliVersion';
import { buildClaudeMemoryMd, buildContextMd } from './contextMarkdown';
import { PARSER_VERSION } from '../parser/astParser';

function buildCursorRulesFragment(projectName: string, files: FileContext[]): string {
  const topImports = new Map<string, number>();
  for (const f of files) {
    for (const d of new Set(f.dependencies)) {
      topImports.set(d, (topImports.get(d) ?? 0) + 1);
    }
  }
  const sorted = [...topImports.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([k]) => k);

  return [
    `# CodeContext — ${projectName}`,
    '',
    'Before editing, read `.ai-context/CLAUDE.md` (orientation) and `.ai-context/CONTEXT.md` (key files, modules).',
    'Per-file detail lives in `.ai-context/files/*.json`; search with `codecontext query "<topic>"`.',
    '',
    'Frequent external dependencies:',
    ...sorted.map((s) => `- ${s}`),
    '',
  ].join('\n');
}

/** Write only when content changed (keeps mtimes stable for git / file watchers). */
function writeIfChanged(file: string, content: string): boolean {
  try {
    if (fs.readFileSync(file, 'utf-8') === content) return false;
  } catch {
    /* missing */
  }
  fs.writeFileSync(file, content);
  return true;
}

export interface WriteResult {
  contextDir: string;
  indexBytes: number;
  contextMdBytes: number;
  claudeMdBytes: number;
  filesWritten: number;
  staleRemoved: number;
}

/**
 * Write generated context to .ai-context/ folder
 */
export async function writeContext(
  fileContexts: FileContext[],
  projectGraph: ProjectGraph,
  baseDir: string,
  warnings: string[] = [],
  stats?: IndexStats,
  manifestExtra: Record<string, { mtimeMs?: number; size?: number }> = {}
): Promise<WriteResult> {
  const contextDir = path.join(baseDir, '.ai-context');
  const filesDir = path.join(contextDir, 'files');
  fs.mkdirSync(filesDir, { recursive: true });
  fs.mkdirSync(path.join(contextDir, 'cache'), { recursive: true });

  const manifest: ContextManifest = {};
  const keep = new Set<string>();
  let filesWritten = 0;

  for (const context of fileContexts) {
    const name = `${fileJsonSlug(context.filePath)}.json`;
    keep.add(name);
    if (writeIfChanged(path.join(filesDir, name), JSON.stringify(context, null, 2))) filesWritten++;
    manifest[context.filePath] = {
      contentHash: context.contentHash ?? sha256Hex(context.summary),
      summaryHash: sha256Hex(`${context.purpose}\n${context.summary}`),
      ...manifestExtra[context.filePath],
    };
  }

  // Remove per-file JSON for files that were deleted or renamed since the last run.
  let staleRemoved = 0;
  for (const name of fs.readdirSync(filesDir)) {
    if (name.endsWith('.json') && !keep.has(name)) {
      fs.rmSync(path.join(filesDir, name), { force: true });
      staleRemoved++;
    }
  }

  writeIfChanged(path.join(contextDir, 'graph.json'), JSON.stringify(projectGraph, null, 2));

  const languages = Array.from(new Set(fileContexts.map((c) => c.language)));
  const modules = Array.from(new Set(fileContexts.flatMap((c) => c.dependencies))).sort();

  const projectIndex: ProjectIndex = {
    schemaVersion: SCHEMA_VERSION,
    cliVersion: getCliVersion(),
    parserVersion: PARSER_VERSION,
    projectName: path.basename(baseDir),
    generatedAt: projectGraph.generatedAt,
    totalFiles: fileContexts.length,
    languages,
    modules,
    files: fileContexts,
    graph: projectGraph,
    warnings,
    ...(stats ? { stats } : {}),
  };

  const indexJson = JSON.stringify(projectIndex, null, 2);
  fs.writeFileSync(path.join(contextDir, 'index.json'), indexJson);
  writeIfChanged(path.join(contextDir, 'manifest.json'), JSON.stringify(manifest, null, 2));

  const contextMd = buildContextMd(projectIndex.projectName, fileContexts, projectGraph);
  const claudeMd = buildClaudeMemoryMd(projectIndex.projectName, fileContexts, projectGraph);
  writeIfChanged(path.join(contextDir, 'CONTEXT.md'), contextMd);
  writeIfChanged(
    path.join(contextDir, '.cursorrules.fragment'),
    buildCursorRulesFragment(projectIndex.projectName, fileContexts)
  );
  writeIfChanged(path.join(contextDir, 'CLAUDE.md'), claudeMd);

  return {
    contextDir,
    indexBytes: Buffer.byteLength(indexJson),
    contextMdBytes: Buffer.byteLength(contextMd),
    claudeMdBytes: Buffer.byteLength(claudeMd),
    filesWritten,
    staleRemoved,
  };
}
