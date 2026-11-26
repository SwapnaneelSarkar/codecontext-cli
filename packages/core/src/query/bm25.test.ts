import { describe, it, expect } from 'vitest';
import { rankFilesByQuery, tokenize } from './bm25';
import type { FileContext } from '../types/index';

function fc(partial: Partial<FileContext> & { filePath: string }): FileContext {
  return {
    language: 'TypeScript',
    purpose: '',
    exports: [],
    imports: [],
    functions: [],
    dependencies: [],
    dbAccess: [],
    apiUsage: [],
    summary: '',
    ...partial,
  };
}

describe('tokenize', () => {
  it('splits identifiers and keeps the whole symbol', () => {
    const t = tokenize('getUserById parse_http_request');
    expect(t).toEqual(
      expect.arrayContaining(['get', 'user', 'id', 'getuserbyid', 'parse', 'http', 'request', 'parse_http_request'])
    );
  });

  it('drops stopwords and folds plurals', () => {
    expect(tokenize('where are the users')).toEqual(['user']);
  });
});

describe('rankFilesByQuery', () => {
  const files: FileContext[] = [
    fc({
      filePath: 'lib/auth.ts',
      purpose: 'Auth helpers',
      exports: ['login'],
      imports: ['bcrypt'],
      functions: ['login', 'logout'],
      apiUsage: ['express'],
      summary: 'User authentication and session handling',
    }),
    fc({ filePath: 'lib/utils.ts', purpose: 'Misc', exports: ['x'], summary: 'Random helpers' }),
    fc({
      filePath: 'src/services/userRepository.ts',
      exports: ['UserRepository'],
      functions: ['UserRepository.findById'],
      summary: 'Database access for users',
    }),
  ];

  it('prefers files matching query terms', () => {
    const r = rankFilesByQuery('authentication session', files, 5);
    expect(r.length).toBeGreaterThan(0);
    expect(r[0].filePath).toContain('auth');
  });

  it('matches camelCase symbols from natural language', () => {
    const r = rankFilesByQuery('find user by id', files, 5);
    expect(r[0].filePath).toBe('src/services/userRepository.ts');
  });

  it('returns nothing for unknown terms', () => {
    expect(rankFilesByQuery('kubernetes', files)).toEqual([]);
  });
});
