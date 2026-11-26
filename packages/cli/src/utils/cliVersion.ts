import * as fs from 'fs';
import * as path from 'path';

let cached: string | null = null;

export function getCliVersion(): string {
  if (cached) return cached;
  // dist/utils → ../../package.json (also works from src/utils under ts runners)
  for (const rel of ['../../package.json', '../package.json']) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(__dirname, rel), 'utf-8')) as {
        name?: string;
        version?: string;
      };
      if (j.name === '@codecontext/cli' && j.version) return (cached = j.version);
    } catch {
      /* try next */
    }
  }
  return (cached = '0.1.0');
}
