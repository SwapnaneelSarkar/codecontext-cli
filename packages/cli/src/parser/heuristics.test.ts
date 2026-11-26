import { describe, it, expect } from 'vitest';
import { detectApiUsage, detectDbAccess } from './heuristics';

describe('detectDbAccess', () => {
  it('does not flag prose or method names as raw SQL', () => {
    const text = `// select a file from the list\nfunction update(x) { return selectors.select(x); }`;
    expect(detectDbAccess(text, 'TypeScript')).toEqual([]);
  });

  it('flags structural SQL and ORM imports', () => {
    expect(detectDbAccess('db.query(`SELECT id, name FROM users WHERE id = $1`)', 'TypeScript', ['pg'])).toEqual([
      'postgres',
      'raw_sql',
    ]);
    expect(detectDbAccess('', 'Python', ['sqlalchemy.orm'])).toEqual(['sqlalchemy']);
  });
});

describe('detectApiUsage', () => {
  it('does not mistake useRouter / "expression" for express', () => {
    const text = `const router = useRouter(); const expression = 1;`;
    expect(detectApiUsage(text, 'TypeScript', ['next/navigation'])).toEqual(['nextjs']);
  });

  it('detects Next.js route handlers by path + uppercase verb exports', () => {
    const text = 'export async function GET(req) {}';
    expect(detectApiUsage(text, 'TypeScript', [], 'app/api/users/route.ts')).toContain('next_route');
    expect(detectApiUsage('export function get() {}', 'TypeScript', [], 'app/api/users/route.ts')).not.toContain(
      'next_route'
    );
  });

  it('detects frameworks from imports across languages', () => {
    expect(detectApiUsage('', 'Python', ['fastapi'])).toEqual(['fastapi']);
    expect(detectApiUsage('', 'Go', ['github.com/gin-gonic/gin'])).toEqual(['go:gin']);
  });
});
