import { describe, expect, it } from 'vitest';
import { lint } from '../src/lint.ts';
import { ruleById } from '../src/rules/index.ts';
import { classify } from '../src/project.ts';
import { repo } from './helpers.ts';


describe('path index budget', () => {
  // A deep folder first in walk order, then the file the instructions mention.
  const files: Record<string, string> = { 'AGENTS.md': '# Repo\n\n- Handlers live in `src/api/handlers.ts`.\n- Run `npm run build:docs`.\n' };
  for (let i = 0; i < 30; i++) files[`aaa/deep/${i}.txt`] = '';
  files['packages/web/src/api/handlers.ts'] = '';
  files['packages/web/package.json'] = '{"scripts":{"build:docs":"x"}}';
  files['src/other.ts'] = '';
  it('does not report paths or scripts as missing when the index stopped early', () => {
    const root = repo(files);
    const r = lint(root, { pathBudget: 10, rules: [ruleById.get('broken-path-reference')!, ruleById.get('unknown-script')!] });
    expect(r.findings).toEqual([]);
  });
  it('still finds them with a budget large enough', () => {
    const root = repo(files);
    const r = lint(root, { pathBudget: 1000, rules: [ruleById.get('broken-path-reference')!, ruleById.get('unknown-script')!] });
    expect(r.findings).toEqual([]);
  });
});

describe('classify', () => {
  it.each([
    ['CLAUDE.md', 'instructions'],
    ['pkg/AGENTS.md', 'instructions'],
    ['.github/copilot-instructions.md', 'instructions'],
    ['.cursorrules', 'instructions'],
    ['.claude/skills/x/SKILL.md', 'skill'],
    ['plugins/p/skills/x/SKILL.md', 'skill'],
    ['.claude/agents/r.md', 'agent'],
    ['.claude/commands/ship.md', 'command'],
    ['.claude/rules/style.md', 'rule'],
    ['.cursor/rules/ts.mdc', 'cursor-rule'],
    ['README.md', null],
    ['docs/agents/x.md', null],
  ])('%s -> %s', (p, kind) => expect(classify(p)).toBe(kind));
});
