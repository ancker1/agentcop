import { describe, expect, it } from 'vitest';
import { lint } from '../../src/lint.ts';
import { check, repo, skill } from '../helpers.ts';

const goodDesc = 'description: Fill and merge PDF forms. Use when the user mentions a .pdf file or a form.';

describe('file-token-budget', () => {
  it('flags large files', () => {
    expect(check('file-token-budget', { 'packages/a/CLAUDE.md': 'word '.repeat(2500) })[0]!.message).toMatch(/over the 2\.5k budget/);
  });
  it('flags long skill bodies', () => {
    expect(check('file-token-budget', { 'skills/x/SKILL.md': skill('name: x', 'x\n'.repeat(600)) })[0]!.message).toMatch(/lines/);
  });
  it('respects per-kind options', () => {
    expect(check('file-token-budget', { 'CLAUDE.md': 'word '.repeat(2500) }, { rules: { 'file-token-budget': ['warn', { instructions: 5000 }] } })).toEqual([]);
  });
});

describe('always-loaded-budget', () => {
  it('counts root files, unscoped rules and imports', () => {
    const f = check(
      'always-loaded-budget',
      { 'CLAUDE.md': 'See @docs/big.md\n', 'docs/big.md': 'x'.repeat(20000), '.claude/rules/a.md': 'y'.repeat(8000) },
      { rules: { 'always-loaded-budget': ['warn', { maxTokens: 6000 }] } },
    );
    expect(f).toHaveLength(1);
    expect(f[0]!.message).toMatch(/@docs\/big\.md 5\.0k/);
  });
  it('ignores path-scoped rules and nested CLAUDE.md', () => {
    expect(check('always-loaded-budget', { '.claude/rules/a.md': `---\npaths: src/**\n---\n${'y'.repeat(30000)}`, 'pkg/CLAUDE.md': 'z'.repeat(30000) })).toEqual([]);
  });
});

describe('duplicate-content', () => {
  const para = 'Keep functions small and name them after what they return, not how they compute it.';
  it('warns about repeats in the same section, without a fix', () => {
    const f = check('duplicate-content', { 'CLAUDE.md': `# A\n\n${para}\n\nMore.\n\n${para}\n` });
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('warn');
    expect(f[0]!.fix).toBeUndefined();
  });
  it('reports a repeat in another section as info, without a fix', () => {
    const f = check('duplicate-content', { 'CLAUDE.md': `# A\n\n${para}\n\n# B\n\n${para}\n\nEnd.\n` });
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
    expect(f[0]!.fix).toBeUndefined();
  });
  // anthropics/skills doc-coauthoring: each alternative path needs the same step.
  it('skips a step repeated in an alternative "If …:" path', () => {
    const step = 'Inform them that the initial structure with placeholders for all sections will be created.';
    const doc = `## Step 1\n\n**If access to artifacts:**\n\nUse create_file.\n\n${step}\n\n**If no access to artifacts:**\n\nCreate a markdown file.\n\n${step}\n`;
    expect(check('duplicate-content', { 'CLAUDE.md': doc })).toEqual([]);
    const q = 'Generate 5-10 questions that readers would realistically ask about this document.';
    const doc2 = `**If access to sub-agents is available (e.g., in Claude Code):**\n\n### Step 1\n\n${q}\n\n---\n\n**If no access to sub-agents (e.g., claude.ai web interface):**\n\n### Step 1: Predict Reader Questions\n\n${q}\n`;
    expect(check('duplicate-content', { 'CLAUDE.md': doc2 })).toEqual([]);
  });
  // apache/airflow registry/AGENTS.md: "When …:" introduces instructions, it isn't an alternative path.
  it('still reports a repeat when only a "When …:" or a later "If …:" line sits between', () => {
    const when = `${para}\n\nWhen adding or modifying features:\n\n- Test it.\n\n${para}\n`;
    expect(check('duplicate-content', { 'CLAUDE.md': when })).toHaveLength(1);
    const ifOnlyBefore2nd = `${para}\n\nIf the build fails:\n\n- Retry.\n\n${para}\n`;
    expect(check('duplicate-content', { 'CLAUDE.md': ifOnlyBefore2nd })).toHaveLength(1);
  });
  it('suggests importing AGENTS.md when CLAUDE.md copies it', () => {
    const f = check('duplicate-content', { 'AGENTS.md': `- ${para}\n`, 'CLAUDE.md': `- ${para}\n` });
    expect(f[0]!.message).toMatch(/`@AGENTS\.md`/);
  });
  it('ignores short lines and code blocks', () => {
    expect(check('duplicate-content', { 'CLAUDE.md': '- Use pnpm.\n- Use pnpm.\n\n```\nsame long line in a code block, repeated twice here ok\nsame long line in a code block, repeated twice here ok\n```\n' })).toEqual([]);
  });
});

describe('file-token-budget (regressions from real repos)', () => {
  it('counts SKILL.md lines without the trailing newline', () => {
    const body = Array.from({ length: 10 }, (_, i) => `Step ${i}.`).join('\n') + '\n';
    const files = { '.claude/skills/x/SKILL.md': `---\nname: x\n${goodDesc}\n---\n${body}` };
    // Body is lines 5..14: exactly 10 lines.
    expect(check('file-token-budget', files, { rules: { 'file-token-budget': ['warn', { skillMaxLines: 10 }] } })).toEqual([]);
    expect(check('file-token-budget', files, { rules: { 'file-token-budget': ['warn', { skillMaxLines: 9 }] } })).toHaveLength(1);
  });
});

describe('duplicate-content (regressions from real repos)', () => {
  it('ignores license headers in HTML comments when finding duplicates', () => {
    const header = '<!-- SPDX-License-Identifier: Apache-2.0\n     https://www.apache.org/licenses/LICENSE-2.0 -->\n\n';
    expect(check('duplicate-content', { 'AGENTS.md': `${header}Root rules.\n`, 'pkg/AGENTS.md': `${header}Package rules.\n` })).toEqual([]);
  });

  it('does not treat `<!--` in inline code as a comment', () => {
    const para = 'Run the full test suite before every commit and fix failures first.';
    expect(check('duplicate-content', { 'CLAUDE.md': `Start comments with \`<!--\`.\n\n${para}\n\n${para}\n` })).toHaveLength(1);
  });
});

describe('always-loaded-budget (regressions from real repos)', () => {
  it('reports one oversized root file once, and multi-file totals in always-loaded-budget', () => {
    const big = 'Words and more words here. '.repeat(1000);
    expect(check('file-token-budget', { 'CLAUDE.md': big })).toHaveLength(1);
    expect(check('always-loaded-budget', { 'CLAUDE.md': big })).toEqual([]);
    const mid = 'Words and more words here. '.repeat(400);
    expect(check('always-loaded-budget', { 'CLAUDE.md': mid, 'AGENTS.md': mid, '.claude/rules/a.md': mid })).toHaveLength(1);
  });
});

describe('always-loaded context', () => {
  it('counts imported files without their frontmatter, like the files that import them', () => {
    const fm = `---\ndescription: ${'word '.repeat(400)}\n---\n`;
    const body = 'Use pnpm.\n';
    const withFm = lint(repo({ 'CLAUDE.md': '@docs/style.md\n', 'docs/style.md': fm + body }));
    const without = lint(repo({ 'CLAUDE.md': '@docs/style.md\n', 'docs/style.md': body }));
    expect(withFm.alwaysLoadedTokens).toBe(without.alwaysLoadedTokens);
  });
  it('follows imports inside imported files that are not agent files', () => {
    const r = lint(repo({ 'CLAUDE.md': '@docs/a.md\n', 'docs/a.md': '@b.md\n', 'docs/b.md': 'word '.repeat(400) }));
    expect(r.alwaysLoadedTokens).toBeGreaterThan(400);
  });
});

describe('file-token-budget (hard limits)', () => {
  it('reports a Windsurf rule over 12,000 characters', () => {
    const f = check('file-token-budget', { '.windsurf/rules/big.md': skill('trigger: always_on', `${'Use the shared helpers. '.repeat(520)}\n`) });
    expect(f[0]!.message).toMatch(/Windsurf limits a workspace rule file to 12,000/);
  });
  it('reports a custom agent prompt over 30,000 characters', () => {
    const f = check('file-token-budget', { '.github/agents/a.agent.md': skill('description: Plans', `${'Plan carefully. '.repeat(2000)}\n`) });
    expect(f[0]!.message).toMatch(/30,000/);
  });
  it('accepts a Windsurf rule under the limit', () => {
    expect(check('file-token-budget', { '.windsurf/rules/ok.md': skill('trigger: always_on', 'Use pnpm.\n') })).toEqual([]);
  });
});
