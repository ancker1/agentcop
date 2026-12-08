import { describe, expect, it } from 'vitest';
import { check, fixed, skill } from '../helpers.ts';

describe('broken-link', () => {
  it('flags missing relative targets and accepts existing ones', () => {
    const f = check('broken-link', { 'CLAUDE.md': 'See [a](docs/a.md), [b](docs/b.md#x), [web](https://x.dev), [top](#top), [root](/docs/a.md).\n', 'docs/a.md': '' });
    expect(f.map((x) => x.message)).toEqual([expect.stringMatching(/docs\/b\.md#x/)]);
  });
  it('resolves links relative to the file', () => {
    expect(check('broken-link', { 'skills/x/SKILL.md': skill('name: x', 'See [ref](reference.md).'), 'skills/x/reference.md': '' })).toEqual([]);
  });
  it('ignores links inside code', () => {
    expect(check('broken-link', { 'CLAUDE.md': '`[a](missing.md)`\n\n```\n[a](missing.md)\n```\n' })).toEqual([]);
  });
});

describe('broken-import', () => {
  it('flags missing @imports in CLAUDE.md', () => {
    const f = check('broken-import', { 'CLAUDE.md': 'See @docs/arch.md and @README.md. Mail a@b.co.\n', 'README.md': '' });
    expect(f).toHaveLength(1);
    expect(f[0]!.message).toMatch(/@docs\/arch\.md/);
  });
  it('ignores AGENTS.md, code spans, home paths and @mentions', () => {
    expect(check('broken-import', { 'AGENTS.md': 'See @docs/arch.md\n', 'CLAUDE.md': 'Ask @alice. `@types/node`. @~/.claude/me.md\n' })).toEqual([]);
  });
});

describe('broken-link (regressions from real repos)', () => {
  const plugin = (name: string) => ({ [`${name}/.claude-plugin/plugin.json`]: '{}' });

  // Astro #18982: core/encryption.ts moved into packages/runtime.
  const astro = {
    '.agents/skills/review/SKILL.md': skill(
      'name: review\ndescription: Review code. Use when asked to review a PR.',
      'See [encryption](../../../packages/astro/src/core/encryption.ts#L10) and [app](../../../packages/astro/src/core/app/).\n',
    ),
    'packages/astro/src/core/app/index.ts': '',
    'packages/runtime/src/internal/core/encryption.ts': '',
  };

  const links = (body: string) => check('broken-link', { 'CLAUDE.md': body, 'docs/a.md': '' }).map((f) => f.message);

  it('substitutes CLAUDE_SKILL_DIR and CLAUDE_PLUGIN_ROOT in links', () => {
    const files = { ...plugin('p'), 'p/skills/s/SKILL.md': skill('name: s', 'See [pipeline](${CLAUDE_SKILL_DIR}/pipeline.md) and [x](${CLAUDE_PLUGIN_ROOT}/docs/missing.md).'), 'p/skills/s/pipeline.md': '' };
    expect(check('broken-link', files).map((x) => x.message)).toEqual([expect.stringMatching(/missing\.md/)]);
  });

  it('reports missing LICENSE and README links', () => {
    expect(check('broken-link', { 'CLAUDE.md': 'See [license](LICENSE) and [docs](URL).\n' }).map((x) => x.message)).toEqual([expect.stringMatching(/LICENSE/)]);
  });

  it('follows folder symlinks checked out as stub files (TanStack/router, posthog)', () => {
    const files = {
      '.agents/skills/bench/SKILL.md': '---\nname: bench\ndescription: Run the benchmarks. Use when asked to benchmark.\n---\n\nRun it.\n',
      '.claude/skills': '../.agents/skills',
      'AGENTS.md': 'See [bench](.claude/skills/bench/SKILL.md) and [gone](.claude/skills/gone/SKILL.md).\n',
      'CLAUDE.md': 'AGENTS.md',
    };
    const f = check('broken-link', files);
    expect(f.map((x) => x.message)).toEqual(['Link target `.claude/skills/gone/SKILL.md` does not exist.']);
  });

  it('accepts links written from the repo root in repo files (posthog)', () => {
    const files = {
      '.agents/code-style.md': '',
      '.claude/agents/reviewer.md': '---\nname: reviewer\ndescription: Reviews code. Use when asked for a review.\n---\n\nRead [style](.agents/code-style.md) and [index](index.ts).\n',
    };
    expect(check('broken-link', files).map((f) => f.message)).toEqual(['Link target `index.ts` does not exist.']);
  });

  it('accepts files generated from a template next to them (posthog)', () => {
    const files = { 'skills/q/references/models.md.j2': '', 'skills/q/SKILL.md': '---\nname: q\ndescription: Query data. Use when asked to query.\n---\n\nSee [models](./references/models.md) and `references/models.md`.\n' };
    expect(check('broken-link', files)).toEqual([]);
    expect(check('broken-path-reference', files)).toEqual([]);
  });

  it('skips site URLs and placeholders in links (next.js, posthog, prisma)', () => {
    const files = { 'CLAUDE.md': 'See [hydration](/docs/app/guides/preventing-flash), [exp](/experiments/42), [x](...) and [api](/docs/api.md).\n' };
    expect(check('broken-link', files).map((f) => f.message)).toEqual(['Link target `/docs/api.md` does not exist.']);
  });

  it('reads angle-bracket link targets with parentheses (lobe-chat)', () => {
    const files = { 'src/app/(backend)/api/x.ts': '', 'CLAUDE.md': 'See [workflows](<src/app/(backend)/api/>) and [gone](<src/app/(backend)/old/>).\n' };
    expect(check('broken-link', files).map((f) => f.message)).toEqual(['Link target `src/app/(backend)/old/` does not exist.']);
  });

  it('skips links relative to a GitHub page (n8n)', () => {
    expect(check('broken-link', { 'CLAUDE.md': 'Read [guidelines](../blob/master/CONTRIBUTING.md#community).\n' })).toEqual([]);
  });

  it('skips placeholder link targets with spaces (n8n)', () => {
    expect(check('broken-link', { 'CLAUDE.md': 'Link it as [TEAM-1](<ticket url>).\n' })).toEqual([]);
  });

  it('suggests where a linked file moved and fixes it when the name is unique', () => {
    expect(check('broken-link', astro).map((f) => f.message)).toEqual([
      'Link target `../../../packages/astro/src/core/encryption.ts#L10` does not exist. Did you mean `../../../packages/runtime/src/internal/core/encryption.ts#L10`?',
    ]);
    expect(fixed('broken-link', astro, '.agents/skills/review/SKILL.md')).toContain('[encryption](../../../packages/runtime/src/internal/core/encryption.ts#L10)');
  });

  it('does not guess between files that match equally well', () => {
    const files = {
      'CLAUDE.md': 'See [config](config/settings.json).\n',
      'config/other.json': '',
      'apps/a/settings.json': '',
      'apps/b/settings.json': '',
    };
    expect(check('broken-link', files).map((f) => f.message)).toEqual(['Link target `config/settings.json` does not exist.']);
  });

  it('does not match only on a generic file name in another folder', () => {
    const files = {
      'CLAUDE.md': 'See [guide](docs/setup/README.md).\n',
      'docs/other.md': '',
      'packages/ui/README.md': '',
    };
    expect(check('broken-link', files).map((f) => f.message)).toEqual(['Link target `docs/setup/README.md` does not exist.']);
  });

  it('reads destinations the old regex missed or misread', () => {
    // Nested brackets in the text, a title, balanced parens, an angle-bracket path with spaces.
    expect(links('See [the [api] guide](docs/gone.md "Guide") and [x](docs/(old)/b.md) and [y](<docs/my file.md>).\n')).toEqual([
      'Link target `docs/gone.md` does not exist.',
      'Link target `docs/(old)/b.md` does not exist.',
      'Link target `docs/my file.md` does not exist.',
    ]);
  });

  it('ignores links in HTML comments, inline code, fenced and indented code', () => {
    const body = [
      '<!-- see [old](docs/gone.md) -->',
      'Write `[x](docs/gone.md)` for a link.',
      '',
      '```md',
      '[x](docs/gone.md)',
      '```',
      '',
      '    [x](docs/gone.md)',
      '',
      '[ok](docs/a.md)',
    ].join('\n');
    expect(links(body)).toEqual([]);
  });

  it('reads reference definitions and image links inside links', () => {
    expect(links('[![badge](docs/badge.svg)](docs/a.md) and the [guide].\n\n[guide]: docs/gone.md "Guide"\n')).toEqual([
      'Link target `docs/badge.svg` does not exist.',
      'Link target `docs/gone.md` does not exist.',
    ]);
  });

  it('fixes the destination in place, keeping the title and anchor', () => {
    const files = { 'CLAUDE.md': 'See [a `]` b](guide/setup.md#install "Setup") now.\n', 'docs/guide/setup.md': '' };
    expect(fixed('broken-link', files, 'CLAUDE.md')).toBe('See [a `]` b](docs/guide/setup.md#install "Setup") now.\n');
  });

  it('checks definitions that are used and skips unused ones (template placeholders)', () => {
    const body = 'See the [guide][g].\n\n[g]: docs/gone.md\n\n1. [Step 1]: [Description]\n2. [Step 2]: [Description]\n';
    expect(check('broken-link', { 'CLAUDE.md': body }).map((f) => f.message)).toEqual(['Link target `docs/gone.md` does not exist.']);
  });
});

describe('broken-import (regressions from real repos)', () => {
  it('skips npm package names, template links and prose "make"', () => {
    expect(check('broken-import', { 'CLAUDE.md': 'Uses @babel/parser and @acme/server.\n' })).toEqual([]);
    expect(check('broken-link', { 'CLAUDE.md': 'See [docs](URL), [t](./tracks/{id}/) and the ${LICENSE} [LICENSE](LICENSE).\n' })).toEqual([]);
    expect(check('unknown-script', { Makefile: 'test:\n\techo', 'CLAUDE.md': '```\nUse vcr to make assertions.\nmake tset\n```\n' }).map((x) => x.message)).toEqual([expect.stringMatching(/tset/)]);
  });
});
