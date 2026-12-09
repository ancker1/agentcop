import { describe, expect, it } from 'vitest';
import { check, repo, skill } from '../helpers.ts';
import { lint } from '../../src/lint.ts';

const lintCount = (files: Record<string, string>) => lint(repo(files)).files.length;

const goodDesc = 'description: Fill and merge PDF forms. Use when the user mentions a .pdf file or a form.';

describe('skill-description', () => {
  it('flags a missing description', () => {
    expect(check('skill-description', { 'skills/x/SKILL.md': skill('name: x') })[0]!.message).toMatch(/no `description`/);
  });
  it('skips manual-only skills without description', () => {
    expect(check('skill-description', { 'skills/x/SKILL.md': skill('name: x\ndisable-model-invocation: true') })).toEqual([]);
  });
  it('flags short descriptions', () => {
    expect(check('skill-description', { 'skills/x/SKILL.md': skill('description: PDF utils') })[0]!.message).toMatch(/only 9 characters/);
  });
  it('flags descriptions cut off in the listing', () => {
    const long = 'Use when the user asks. ' + 'x'.repeat(1600);
    expect(check('skill-description', { 'skills/x/SKILL.md': skill(`description: ${long}`) })[0]!.message).toMatch(/cuts the listing/);
  });
  it('notes the Agent Skills 1,024 character limit as info', () => {
    const f = check('skill-description', { 'skills/x/SKILL.md': skill(`description: Use when asked. ${'y'.repeat(1100)}`) });
    expect(f[0]!.severity).toBe('info');
  });
});

describe('description-trigger', () => {
  it('flags descriptions without a trigger', () => {
    expect(check('description-trigger', { 'skills/x/SKILL.md': skill('description: Helpers for the billing service and its database models.') })).toHaveLength(1);
  });
  it('accepts "use when", when_to_use, and manual-only skills', () => {
    expect(
      check('description-trigger', {
        'skills/a/SKILL.md': skill(goodDesc),
        'skills/b/SKILL.md': skill('description: Billing helpers.\nwhen_to_use: Invoices, refunds'),
        'skills/c/SKILL.md': skill('description: Billing helpers.\ndisable-model-invocation: true'),
        '.claude/agents/r.md': skill('name: r\ndescription: Reviews code. Use proactively after edits.'),
      }),
    ).toEqual([]);
  });
});

describe('overlapping-descriptions', () => {
  it('flags near-identical skills', () => {
    const f = check('overlapping-descriptions', {
      'skills/a/SKILL.md': skill('description: Write and review Postgres migrations and schema changes. Use when the user asks about migrations.'),
      'skills/b/SKILL.md': skill('description: Review Postgres schema changes and migrations. Use when the user asks about schema migrations.'),
    });
    expect(f).toHaveLength(1);
    expect(f[0]!.file).toBe('skills/b/SKILL.md');
  });
  it('accepts distinct skills', () => {
    expect(
      check('overlapping-descriptions', {
        'skills/a/SKILL.md': skill('description: Write Postgres migrations. Use when the user changes the database schema.'),
        'skills/b/SKILL.md': skill('description: Draft release notes from merged pull requests. Use when preparing a release.'),
      }),
    ).toEqual([]);
  });
});

describe('cursor-rule-activation', () => {
  it('flags rules that never apply', () => {
    expect(check('cursor-rule-activation', { '.cursor/rules/a.mdc': skill('alwaysApply: false', 'Use Tailwind.') })).toHaveLength(1);
  });
  it('notes globs ignored by alwaysApply', () => {
    expect(check('cursor-rule-activation', { '.cursor/rules/a.mdc': skill('alwaysApply: true\nglobs: "*.ts"') })[0]!.severity).toBe('info');
  });
  it('accepts globs or description', () => {
    expect(check('cursor-rule-activation', { '.cursor/rules/a.mdc': skill('globs: "*.tsx"'), '.cursor/rules/b.mdc': skill('description: Styling rules') })).toEqual([]);
  });
});

describe('overlapping-descriptions (regressions from real repos)', () => {
  const plugin = (name: string) => ({ [`${name}/.claude-plugin/plugin.json`]: '{}' });

  it('only compares descriptions and content within one plugin', () => {
    const desc = 'description: Manage channel access and allowlists. Use when the user asks who can message the bot.';
    const files = { ...plugin('discord'), ...plugin('telegram'), 'discord/skills/access/SKILL.md': skill(desc, 'Run the pairing flow and update the allowlist for the channel safely.'), 'telegram/skills/access/SKILL.md': skill(desc, 'Run the pairing flow and update the allowlist for the channel safely.') };
    expect(check('overlapping-descriptions', files)).toEqual([]);
    expect(check('duplicate-content', files)).toEqual([]);
  });
});

describe('skill-description (regressions from real repos)', () => {
  it('does not lint a CLAUDE.md that is a symlink stub', () => {
    const files = { 'AGENTS.md': 'Use pnpm.\n', 'CLAUDE.md': 'AGENTS.md' };
    expect(check('skill-description', files)).toEqual([]);
    expect(lintCount(files)).toBe(1);
  });

  it('lints skills in .agents/skills (posthog, lobe-chat)', () => {
    const files = { '.agents/skills/ci/SKILL.md': '---\nname: ci\ndescription: x\n---\n\nRun it.\n' };
    expect(check('skill-description', files)).toHaveLength(1);
  });
});

describe('windsurf-rule-activation', () => {
  it('flags a glob rule without globs and a model_decision rule without a description', () => {
    const f = check('windsurf-rule-activation', { '.windsurf/rules/a.md': skill('trigger: glob', 'Use Vitest.'), '.windsurf/rules/b.md': skill('trigger: model_decision', 'Use the design tokens.') });
    expect(f.map((x) => x.message)).toEqual([expect.stringMatching(/no `globs`/), expect.stringMatching(/no `description`/)]);
  });
  it('notes globs that a non-glob trigger ignores', () => {
    expect(check('windsurf-rule-activation', { '.windsurf/rules/a.md': skill('trigger: always_on\nglobs: "*.ts"') })[0]!.severity).toBe('info');
  });
  it('accepts rules that load', () => {
    const files = {
      '.windsurf/rules/a.md': skill('trigger: glob\nglobs: **/*.test.ts', 'Use Vitest.'),
      '.windsurf/rules/b.md': skill('trigger: model_decision\ndescription: Styling with the design tokens', 'Use tokens.'),
      '.devin/rules/c.md': skill('trigger: manual', 'Release steps.'),
    };
    expect(check('windsurf-rule-activation', files)).toEqual([]);
  });
});

describe('cline-rule-paths', () => {
  it('flags paths written as a string, which Cline ignores', () => {
    const f = check('cline-rule-paths', { '.clinerules/api.md': skill('paths: "src/api/**"', 'Validate bodies.') });
    expect(f[0]!.message).toMatch(/only as a list.*- "src\/api\/\*\*"/s);
  });
  it('flags an empty list', () => {
    expect(check('cline-rule-paths', { '.clinerules/api.md': skill('paths: []', 'Validate bodies.') })[0]!.message).toMatch(/never loads/);
  });
  it('accepts a list, and rules without paths', () => {
    expect(check('cline-rule-paths', { '.clinerules/api.md': skill('paths:\n  - "src/api/**"', 'Validate bodies.'), '.clinerules/general.md': 'Write tests first.\n' })).toEqual([]);
  });
});
