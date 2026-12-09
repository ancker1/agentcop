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
    ['.github/prompts/review.prompt.md', 'copilot-prompt'],
    ['.github/agents/planner.agent.md', 'copilot-agent'],
    ['.github/chatmodes/plan.chatmode.md', 'copilot-agent'],
    ['.github/agents/README.md', null],
    ['.windsurf/rules/style.md', 'windsurf-rule'],
    ['.devin/rules/style.md', 'windsurf-rule'],
    ['.clinerules', 'instructions'],
    ['.clinerules/style.md', 'cline-rule'],
    ['.clinerules/notes.txt', 'cline-rule'],
    ['.cline/rules/style.md', 'cline-rule'],
    ['.clinerules/workflows/release.md', null],
    ['README.md', null],
    ['docs/agents/x.md', null],
  ])('%s -> %s', (p, kind) => expect(classify(p)).toBe(kind));
});

describe('folders of other tools', () => {
  it('finds Windsurf, Devin, Cline and Copilot files, and Gemini CLI commands at any depth', () => {
    const r = lint(
      repo({
        '.windsurf/rules/a.md': '---\ntrigger: always_on\n---\nUse pnpm.\n',
        '.devin/rules/b.md': '---\ntrigger: manual\n---\nRelease steps.\n',
        '.clinerules/c.md': 'Write tests first.\n',
        '.github/prompts/d.prompt.md': '---\ndescription: Review\n---\nReview the diff.\n',
        '.github/agents/e.agent.md': '---\ndescription: Plans work\n---\nPlan it.\n',
        '.gemini/commands/git/commit.toml': 'prompt = "Write a commit message"\n',
        '.gemini/commands/notes.md': '# not a command\n',
      }),
    );
    expect(r.files.map((f) => `${f.kind} ${f.path}`).sort()).toEqual([
      'cline-rule .clinerules/c.md',
      'copilot-agent .github/agents/e.agent.md',
      'copilot-prompt .github/prompts/d.prompt.md',
      'windsurf-rule .devin/rules/b.md',
      'windsurf-rule .windsurf/rules/a.md',
    ]);
    expect(r.configs.map((c) => `${c.kind} ${c.path} ${c.baseDir || '.'}`)).toEqual(['gemini-command .gemini/commands/git/commit.toml .']);
    const always = Object.fromEntries(r.files.map((f) => [f.path, f.alwaysLoaded]));
    expect(always).toMatchObject({ '.windsurf/rules/a.md': true, '.devin/rules/b.md': false, '.clinerules/c.md': true, '.github/prompts/d.prompt.md': false });
  });
});

describe('tool folders read for their config only', () => {
  it('reads .vscode/mcp.json, .gemini/settings.json and .codex/config.toml, but not skill copies in those folders (lobe-chat)', () => {
    const skill = '---\nname: x\ndescription: Use when testing x.\n---\nBody.\n';
    const r = lint(repo({ '.agents/skills/x/SKILL.md': skill, '.codex/skills/x/SKILL.md': skill, '.gemini/skills/x/SKILL.md': skill, '.codex/config.toml': 'model = "o3"\n', '.gemini/settings.json': '{}', '.vscode/mcp.json': '{"servers":{}}', '.vscode/notes.md': '# x\n' }));
    expect(r.files.map((f) => f.path)).toEqual(['.agents/skills/x/SKILL.md']);
    expect(r.configs.map((c) => c.path).sort()).toEqual(['.codex/config.toml', '.gemini/settings.json', '.vscode/mcp.json']);
  });
});

describe('names that are also Object properties (regressions from real repos)', () => {
  it('walks a folder named constructor (TizenTubeCobalt)', () => {
    const r = lint(repo({ 'src/constructor/index.js': 'x', 'CLAUDE.md': '# Repo\n\nRun the tests.\n' }));
    expect(r.files.map((f) => f.path)).toEqual(['CLAUDE.md']);
  });
  it('treats keys like constructor and toString as unknown, not as built-in data', () => {
    const r = lint(repo({ '.claude/settings.json': '{ "toString": 1, "constructor": 2 }\n', '.github/agents/a.agent.md': '---\ndescription: Plans\nconstructor: x\n---\nPlan.\n' }));
    expect(r.findings.filter((f) => f.ruleId === 'unknown-setting' || f.ruleId === 'unknown-frontmatter-field').map((f) => f.message)).toEqual([
      expect.stringMatching(/`toString` is not a Claude Code setting/),
      expect.stringMatching(/`constructor` is not a Claude Code setting/),
      expect.stringMatching(/Unknown custom agent field `constructor`/),
    ]);
  });
});
