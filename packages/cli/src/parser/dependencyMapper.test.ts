import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { scanProject } from './fileScanner';
import { parseProjectFiles } from './astParser';
import { mapDependencies } from './dependencyMapper';

let root: string;

function write(rel: string, content: string) {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
}

async function resolveAll() {
  const scan = await scanProject(root);
  const { contexts } = await parseProjectFiles(scan.files, root, { writeCache: false });
  return mapDependencies(contexts, root, scan.manifests);
}

function resolvedOf(map: Awaited<ReturnType<typeof resolveAll>>['map'], file: string) {
  return Object.fromEntries(map.get(file)!.importRecords.map((r) => [r.specifier, r.resolvedPath]));
}

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-resolve-'));
  // TS monorepo: path aliases (with extends), workspace package, ESM .js specifiers
  // No baseUrl in the base: TS then resolves `paths` relative to the config that declares them.
  write('tsconfig.base.json', '{ "compilerOptions": { /* shared */ "strict": true, }, }');
  write('apps/web/tsconfig.json', '{ "extends": "../../tsconfig.base.json", "compilerOptions": { "paths": { "@/*": ["./src/*"] }, }, }');
  write('apps/web/src/page.tsx', `import { Button } from '@/components/Button';\nimport { util } from '@acme/shared';\nimport { sub } from '@acme/shared/sub';\nimport './styles.css';\nimport React from 'react';`);
  write('apps/web/src/components/Button.tsx', `import { helper } from './helper.js';\nexport const Button = () => helper();`);
  write('apps/web/src/components/helper.ts', 'export const helper = () => 1;');
  write('packages/shared/package.json', '{ "name": "@acme/shared", "main": "dist/index.js" }');
  write('packages/shared/src/index.ts', "export const util = 1;\nexport type { T } from './types';");
  write('packages/shared/src/types.ts', "import type { util } from './index';\nexport type T = typeof util;");
  write('packages/shared/src/sub.ts', 'export const sub = 2;');
  // Python package with relative, absolute and submodule imports
  write('svc/app/__init__.py', '');
  write('svc/app/models.py', 'class User: pass');
  write('svc/app/api.py', 'from . import models\nfrom .models import User\nfrom app.db import session\nimport requests');
  write('svc/app/db.py', 'session = None');
  // Go module
  write('go.mod', 'module example.com/svc\n\ngo 1.22\n');
  write('cmd/server/main.go', 'package main\n\nimport (\n\t"fmt"\n\t"example.com/svc/internal/store"\n)\n\nfunc main() { fmt.Println(store.New()) }');
  write('internal/store/store.go', 'package store\n\nfunc New() int { return 1 }');
  write('internal/store/store_test.go', 'package store');
  // Dart package
  write('mobile/pubspec.yaml', 'name: mobile_app\n');
  write('mobile/lib/main.dart', "import 'package:mobile_app/screens/home.dart';\nimport 'package:flutter/material.dart';\nvoid main() {}");
  write('mobile/lib/screens/home.dart', "import '../models/user.dart';\nclass Home {}");
  write('mobile/lib/models/user.dart', 'class User {}');
});

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('mapDependencies', () => {
  it('resolves TS aliases (via extends), workspace packages and .js→.ts specifiers', async () => {
    const { map } = await resolveAll();
    expect(resolvedOf(map, 'apps/web/src/page.tsx')).toEqual({
      '@/components/Button': 'apps/web/src/components/Button.tsx',
      '@acme/shared': 'packages/shared/src/index.ts',
      '@acme/shared/sub': 'packages/shared/src/sub.ts',
      './styles.css': null,
      react: null,
    });
    expect(resolvedOf(map, 'apps/web/src/components/Button.tsx')['./helper.js']).toBe(
      'apps/web/src/components/helper.ts'
    );
    expect(map.get('apps/web/src/page.tsx')!.externals).toEqual(['react']);
  });

  it('keeps type-only edges out of the runtime set', async () => {
    const { map } = await resolveAll();
    expect(map.get('packages/shared/src/types.ts')!.resolved).toEqual(['packages/shared/src/index.ts']);
    expect(map.get('packages/shared/src/types.ts')!.runtime).toEqual([]);
  });

  it('resolves Python relative, absolute and submodule imports', async () => {
    const { map } = await resolveAll();
    const r = map.get('svc/app/api.py')!;
    expect(r.resolved.sort()).toEqual(['svc/app/db.py', 'svc/app/models.py']);
    expect(r.externals).toEqual(['requests']);
  });

  it('resolves Go module packages and Dart package:/relative imports', async () => {
    const { map, stats } = await resolveAll();
    expect(map.get('cmd/server/main.go')!.resolved).toEqual(['internal/store/store.go']);
    expect(map.get('cmd/server/main.go')!.externals).toEqual(['fmt']);
    expect(map.get('mobile/lib/main.dart')!.resolved).toEqual(['mobile/lib/screens/home.dart']);
    expect(map.get('mobile/lib/screens/home.dart')!.resolved).toEqual(['mobile/lib/models/user.dart']);
    expect(stats.resolved).toBe(stats.local);
  });
});
