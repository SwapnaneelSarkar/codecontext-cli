import { describe, it, expect } from 'vitest';
import { extractDart, extractGo, extractJsTsLike, extractPython } from './regexExtract';

describe('extractJsTsLike (fallback)', () => {
  it('extracts imports and exports', () => {
    const src = `
      import x from 'lodash';
      export function hello() {}
    `;
    const e = extractJsTsLike(src);
    expect(e.imports).toContain('lodash');
    expect(e.exports).toContain('hello');
  });

  it('ignores commented-out imports and records re-exports', () => {
    const e = extractJsTsLike(`
      // import old from 'removed-pkg';
      export { a as b, c } from './util';
      export * as ns from './ns';
      export type { T } from './types';
      export const handler = async (req: Req): Promise<Res> => res;
      export default class Store {}
    `);
    expect(e.imports).not.toContain('removed-pkg');
    expect(e.imports).toEqual(expect.arrayContaining(['./util', './ns', './types']));
    expect(e.importDetails.find((d) => d.specifier === './types')?.isTypeOnly).toBe(true);
    expect(e.exports).toEqual(expect.arrayContaining(['b', 'c', 'ns', 'handler', 'Store']));
    expect(e.functions).toContain('handler');
  });
});

describe('extractPython', () => {
  it('separates methods from nested functions and reads __all__ tuples', () => {
    const e = extractPython(`"""Doc with def fake(): inside."""
from . import events, tasks as t
from ..base import (
    A,
    B,
)
import os, sys as system
__all__ = 'run', 'Loop'

class Loop(Base,
           Mixin):
    def start(self):
        def inner():
            pass
    async def stop(self):
        pass

def run():
    pass
`);
    expect(e.functions).toEqual(['Loop.start', 'Loop.stop', 'run']);
    expect(e.exports).toEqual(['run', 'Loop']);
    expect(e.imports).toEqual(expect.arrayContaining(['.', '..base', 'os', 'sys']));
    expect(e.importDetails.find((d) => d.specifier === '.')?.names).toEqual(['events', 'tasks']);
    expect(e.dependencies).toEqual(expect.arrayContaining(['os', 'sys']));
  });
});

describe('extractGo', () => {
  it('extracts aliased imports, methods and exported types', () => {
    const e = extractGo(`package gin

import (
	"net/http"
	json "github.com/gin-gonic/gin/internal/json"
	_ "embed"
)

// func Commented() {}
type Engine struct{}
type (
	HandlerFunc func(*Context)
	private int
)

func New() *Engine { return nil }
func (engine *Engine) Run(addr ...string) error { return nil }
`);
    expect(e.imports).toEqual(['net/http', 'github.com/gin-gonic/gin/internal/json', 'embed']);
    expect(e.functions).toEqual(['New', 'Engine.Run']);
    expect(e.exports).toEqual(expect.arrayContaining(['New', 'Engine', 'HandlerFunc']));
    expect(e.exports).not.toContain('private');
    expect(e.exports).not.toContain('Commented');
    expect(e.dependencies).toContain('github.com/gin-gonic/gin');
  });
});

describe('extractDart', () => {
  it('finds members without mistaking widget constructor calls for functions', () => {
    const e = extractDart(`
import 'package:flutter/material.dart';
import '../models/user.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});
  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  bool get isValid => true;
  @override
  Widget build(BuildContext context) {
    return Scaffold(body: const Text('hi'));
  }
  Future<void> _submit() async {
    await api.login();
  }
}

void main() => runApp(const App());
`);
    expect(e.exports).toEqual(['LoginScreen']);
    expect(e.functions).toEqual(
      expect.arrayContaining(['LoginScreen.createState', '_LoginScreenState.build', '_LoginScreenState._submit', '_LoginScreenState.isValid', 'main'])
    );
    for (const bogus of ['Scaffold', 'Text', 'runApp', 'login', 'LoginScreen', 'LoginScreen.LoginScreen']) {
      expect(e.functions).not.toContain(bogus);
    }
    expect(e.imports).toEqual(['package:flutter/material.dart', '../models/user.dart']);
    expect(e.dependencies).toEqual(['flutter']);
  });
});
