import { describe, expect, it } from 'vitest';
import { braceExpansions, compileGlob, type GlobDialect } from '../src/glob.ts';

describe('glob dialects', () => {
  const cases: [GlobDialect, string, string, boolean][] = [
    // .gitignore (and agentcop's ignore config)
    ['gitignore', 'vendor/**', 'vendor/a/CLAUDE.md', true],
    ['gitignore', 'docs/', 'docs/x/y.md', true],
    ['gitignore', 'ios/', 'ios', true],
    ['gitignore', 'ios/', 'apps/app/ios', true],
    ['gitignore', '/build', 'apps/build/x.js', false],
    ['gitignore', '/build', 'build/x.js', true],
    // Claude Code paths (code.claude.com/docs/en/memory#path-specific-rules)
    ['gitignore', '**/*.ts', 'a/b/c.ts', true],
    ['gitignore', 'src/**/*', 'src/a/b.ts', true],
    ['gitignore', '*.md', 'a/b/CLAUDE.md', true],
    ['gitignore', '/*.md', 'README.md', true],
    ['gitignore', '/*.md', 'docs/README.md', false],
    ['gitignore', 'src/components/*.tsx', 'src/components/A.tsx', true],
    ['gitignore', 'src/components/*.tsx', 'src/components/x/A.tsx', false],
    ['gitignore', 'src/**/*.{ts,tsx}', 'src/a/B.tsx', true],
    ['gitignore', '**/*.ts', '.github/x.ts', true],
    // Cursor globs (cursor.com/docs/rules)
    ['anchored', '*.ts', 'a.ts', true],
    ['anchored', '*.ts', 'src/a.ts', false],
    ['anchored', '**/*.ts', 'src/a/b.ts', true],
    ['anchored', 'src/**', 'src/a/b.tsx', true],
    ['anchored', 'src/**/*.tsx', 'src/a/b.tsx', true],
    ['anchored', 'tailwind.config.*', 'tailwind.config.js', true],
    // Copilot on GitHub.com (docs.github.com, path-specific custom instructions)
    ['anchored', '*.py', 'a.py', true],
    ['anchored', '*.py', 'src/a.py', false],
    ['anchored', 'src/*.py', 'src/foo/bar.py', false],
    ['anchored', 'src/**/*.py', 'src/foo.py', true],
    ['anchored', '**/subdir/**/*.py', 'subdir/foo.py', true],
    ['anchored', '**/subdir/**/*.py', 'deep/parent/subdir/nested/qux.py', true],
    ['anchored', '**/subdir/**/*.py', 'foo.py', false],
    // Copilot in VS Code: relative patterns get **/ in front (computeAutomaticInstructions.ts)
    ['vscode', 'src/**/*.js', 'packages/a/src/x.js', true],
    ['vscode', '*.py', 'a/b/c.py', true],
    ['vscode', '/src/*.js', 'packages/a/src/x.js', false],
    ['vscode', 'SRC/*.JS', 'src/x.js', true],
  ];
  it.each(cases)('%s %s on %s is %s', (dialect, pattern, path, expected) => {
    expect(compileGlob(pattern, dialect)(path)).toBe(expected);
  });
  it('counts brace expansions like Claude Code', () => {
    expect(braceExpansions('src/*.{ts,tsx}')).toBe(2);
    expect(braceExpansions('{a,b}/{c,d}/*.{ts,tsx}')).toBe(8);
    expect(braceExpansions('src/**')).toBe(1);
  });
  it('can be passed to Array#some', () => {
    expect(['a.js', 'b.js'].some(compileGlob('*.ts', 'anchored'))).toBe(false);
  });
});
