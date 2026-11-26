import { describe, it, expect } from 'vitest';
import { leadingDocComment, stripComments } from './sourceText';

describe('stripComments', () => {
  it('blanks JS comments but keeps strings, URLs and offsets', () => {
    const src = `// import a from 'nope'\nconst u = 'http://x.dev'; /* import b from "nope2" */\nimport c from "yes";`;
    const out = stripComments(src, 'js');
    expect(out).toHaveLength(src.length);
    expect(out).not.toContain('nope');
    expect(out).toContain("'http://x.dev'");
    expect(out).toContain('import c from "yes"');
    expect(out.split('\n')).toHaveLength(3);
  });

  it('does not treat regex literals or template text as comments/strings', () => {
    const src = "const r = /['\"]\\/\\//g; const t = `a ${b /* c */} // not a comment`; x(); // gone";
    const out = stripComments(src, 'js');
    expect(out).toContain("/['\"]\\/\\//g");
    expect(out).toContain('// not a comment`');
    expect(out).not.toContain('/* c */');
    expect(out).not.toContain('gone');
  });

  it('can blank string contents for structure scanning', () => {
    const out = stripComments(`const s = "a { b"; f('}');`, 'js', { blankStrings: true });
    expect(out).toBe(`const s = "     "; f(' ');`);
  });

  it('handles Python comments and triple-quoted strings', () => {
    const src = `"""def fake():"""\n# def gone():\ndef real():\n    pass`;
    expect(stripComments(src, 'python')).not.toContain('gone');
    expect(stripComments(src, 'python', { blankStrings: true })).not.toContain('fake');
  });
});

describe('leadingDocComment', () => {
  it('skips license headers and lint pragmas', () => {
    const src = `/* Copyright 2024 Acme. MIT License */\n// eslint-disable\n/**\n * Handles user sessions.\n * @module auth\n */\nexport {}`;
    expect(leadingDocComment(src, 'js')).toBe('Handles user sessions.');
  });

  it('reads Python module docstrings', () => {
    expect(leadingDocComment(`#!/usr/bin/env python\n"""Event loop helpers."""\nimport os`, 'python')).toBe(
      'Event loop helpers.'
    );
  });

  it('returns empty when there is no header comment', () => {
    expect(leadingDocComment('const a = 1; // trailing', 'js')).toBe('');
  });
});
