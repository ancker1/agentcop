import { describe, expect, it } from 'vitest';
import { check } from '../helpers.ts';

describe('scope-matches-nothing', () => {
  it('reports Claude rule paths written from the wrong folder (react compiler)', () => {
    const files = {
      'compiler/.claude/rules/rust.md': '---\npaths:\n  - "compiler/crates/**/*.rs"\n  - "compiler/crates/**/Cargo.toml"\n---\nUse anyhow.\n',
      'compiler/crates/core/Cargo.toml': '',
      'compiler/crates/core/src/lib.rs': '',
    };
    expect(check('scope-matches-nothing', files).map((f) => f.message)).toEqual([
      '`paths` matches no files (read from `compiler/`): `compiler/crates/**/*.rs`, `compiler/crates/**/Cargo.toml`. These instructions never load. Fix the patterns, or remove the file if the code is gone.',
    ]);
  });
  it('reports Copilot and Cursor patterns, including braces and comma lists, that match nothing', () => {
    const files = {
      '.github/instructions/api.instructions.md': '---\napplyTo: "src/api/**/*.ts,src/routes/**"\n---\nValidate input.\n',
      '.cursor/rules/ui.mdc': '---\nglobs: packages/ui/**/*.{ts,tsx}\n---\nUse tokens.\n',
      'src/server/index.ts': '',
    };
    const f = check('scope-matches-nothing', files).map((x) => x.message).join('\n');
    expect(f).toContain('`applyTo` matches no files: `src/api/**/*.ts`, `src/routes/**`.');
    expect(f).toContain('`globs` matches no files: `packages/ui/**/*.{ts,tsx}`.');
  });
  it('accepts lists where one pattern matches (trigger.dev), and skips patterns it cannot check', () => {
    const files = {
      '.cursor/rules/tasks.mdc': '---\nglobs: **/trigger/**/*.ts, **/trigger/**/*.js\n---\nUse task().\n',
      '.claude/rules/web.md': '---\npaths:\n  - "apps/web/**/*.{ts,tsx}"\n---\nUse hooks.\n',
      '.claude/rules/build.md': '---\npaths:\n  - "gone/**"\n  - "dist/**/*.js"\n---\nDo not edit.\n',
      '.claude/rules/neg.md': '---\npaths:\n  - "gone/**"\n  - "!legacy/**"\n---\nx\n',
      'src/trigger/hello.ts': '',
      'apps/web/src/App.tsx': '',
    };
    expect(check('scope-matches-nothing', files)).toEqual([]);
  });
  it('accepts nested Cursor rules written from the repo root (mastra)', () => {
    const files = {
      'packages/ui/.cursor/rules/frontend.mdc': '---\nglobs: packages/ui/src/**\n---\nUse tokens.\n',
      'packages/ui/src/button.tsx': '',
    };
    expect(check('scope-matches-nothing', files)).toEqual([]);
  });
});

describe('scope-matches-nothing (regressions from real repos)', () => {
  it('matches relative applyTo patterns at any depth, as VS Code does', () => {
    const files = { '.github/instructions/api.instructions.md': '---\napplyTo: "api/**/*.ts"\n---\nValidate input.\n', 'packages/server/api/users.ts': '' };
    const f = check('scope-matches-nothing', files);
    // Not a warning: it loads in VS Code. A note says GitHub.com Copilot reads it from the root.
    expect(f.map((x) => x.severity)).toEqual(['info']);
    expect(f[0]!.message).toContain('Copilot on GitHub.com');
    // With `**/` it matches everywhere.
    expect(check('scope-matches-nothing', { ...files, '.github/instructions/api.instructions.md': '---\napplyTo: "**/api/**/*.ts"\n---\nx\n' })).toEqual([]);
  });

  it('reads Cursor globs from the root: `*.ts` is the top level only', () => {
    const files = { '.cursor/rules/ts.mdc': '---\nglobs: "*.ts"\n---\nx\n', 'src/a.ts': '' };
    expect(check('scope-matches-nothing', files).map((x) => x.message)).toEqual(['`globs` matches no files: `*.ts`. These instructions never load. Fix the patterns, or remove the file if the code is gone.']);
  });

  it('reads Claude paths like .gitignore: `*.md` at any depth, `/*.md` at the top only', () => {
    const rule = (p: string) => `---\npaths:\n  - "${p}"\n---\nx\n`;
    expect(check('scope-matches-nothing', { '.claude/rules/a.md': rule('*.txt'), 'docs/a.txt': '' })).toEqual([]);
    expect(check('scope-matches-nothing', { '.claude/rules/a.md': rule('/*.txt'), 'docs/a.txt': '' })).toHaveLength(1);
    expect(check('scope-matches-nothing', { '.claude/rules/a.md': rule('src/[ab]*.ts'), 'src/b1.ts': '' })).toEqual([]);
  });

  it('takes braces literally past Claude Code\'s budget of 1,000 expanded patterns', () => {
    const big = '{a,b,c,d,e,f,g,h,i,j}/{a,b,c,d,e,f,g,h,i,j}/{a,b,c,d,e,f,g,h,i,j}/*.{ts,js}';
    const f = check('scope-matches-nothing', { '.claude/rules/a.md': `---\npaths:\n  - "${big}"\n---\nx\n`, 'a/b/c/x.ts': '' });
    expect(f.map((x) => x.message).join('')).toContain('more than 1,000 brace combinations');
    expect(check('scope-matches-nothing', { '.claude/rules/a.md': '---\npaths:\n  - "{a,b}/**/*.{ts,js}"\n---\nx\n', 'a/b/c/x.ts': '' })).toEqual([]);
  });
});
