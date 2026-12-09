import { describe, expect, it } from 'vitest';
import { check, fixed, skill } from '../helpers.ts';

const goodDesc = 'description: Fill and merge PDF forms. Use when the user mentions a .pdf file or a form.';

describe('frontmatter-syntax', () => {
  it('reports unquoted colons with a hint', () => {
    const f = check('frontmatter-syntax', { 'skills/x/SKILL.md': skill('name: x\ndescription: Notes. Use when: asked') });
    expect(f).toHaveLength(1);
    expect(f[0]!.line).toBe(3);
    expect(f[0]!.message).toMatch(/Wrap the value in quotes/);
  });
  it('reports unclosed frontmatter', () => {
    const f = check('frontmatter-syntax', { 'skills/x/SKILL.md': '---\nname: x\n\nbody' });
    expect(f[0]!.message).toMatch(/never closed/);
  });
  it('reports frontmatter that does not start on line 1', () => {
    const f = check('frontmatter-syntax', { 'skills/x/SKILL.md': '\n---\nname: x\n---\nbody' });
    expect(f[0]!.message).toMatch(/first line/);
  });
  it('reports subagents without frontmatter', () => {
    expect(check('frontmatter-syntax', { '.claude/agents/a.md': 'You review code.' })).toHaveLength(1);
  });
  it('reads unquoted Cursor globs leniently but flags them elsewhere', () => {
    expect(check('frontmatter-syntax', { '.cursor/rules/t.mdc': '---\ndescription: Tasks\nglobs: **/trigger/**/*.ts\nalwaysApply: false\n---\nUse v4.\n' })).toEqual([]);
    expect(check('cursor-rule-activation', { '.cursor/rules/t.mdc': '---\nglobs: **/trigger/**/*.ts\n---\nUse v4.\n' })).toEqual([]);
    const f = check('frontmatter-syntax', { '.claude/rules/t.md': '---\npaths: **/*.ts\n---\nUse v4.\n' });
    expect(f[0]!.message).toMatch(/must be quoted/);
  });
  it('accepts valid frontmatter and plain instruction files', () => {
    expect(check('frontmatter-syntax', { 'skills/x/SKILL.md': skill(`name: x\n${goodDesc}`), 'CLAUDE.md': '# Hi\n' })).toEqual([]);
  });
});

describe('unknown-frontmatter-field', () => {
  it('suggests the field the user meant', () => {
    const f = check('unknown-frontmatter-field', { 'skills/x/SKILL.md': skill(`name: x\n${goodDesc}\nallowed_tools: Read`) });
    expect(f).toHaveLength(1);
    expect(f[0]!.message).toMatch(/Did you mean `allowed-tools`/);
  });
  it('knows subagent and Cursor fields', () => {
    expect(check('unknown-frontmatter-field', { '.claude/agents/a.md': skill('name: a\ndescription: d\ntools: Read\npermissionMode: plan') })).toEqual([]);
    expect(check('unknown-frontmatter-field', { '.cursor/rules/a.mdc': skill('description: d\nglobs: "*.ts"\nalwaysApply: false') })).toEqual([]);
  });
  it('rejects name on commands', () => {
    expect(check('unknown-frontmatter-field', { '.claude/commands/c.md': skill('name: c\ndescription: d') })).toHaveLength(1);
  });
  it('honours the allow option', () => {
    expect(check('unknown-frontmatter-field', { 'skills/x/SKILL.md': skill('name: x\nversion: 1') }, { rules: { 'unknown-frontmatter-field': ['warn', { allow: ['version'] }] } })).toEqual([]);
  });
  it('fixes the typo', () => {
    expect(fixed('unknown-frontmatter-field', { 'skills/x/SKILL.md': skill('name: x\nallowed_tools: Read') }, 'skills/x/SKILL.md')).toContain('allowed-tools: Read');
  });
});

describe('skill-name', () => {
  it('flags names that are not lowercase-hyphenated', () => {
    expect(check('skill-name', { 'skills/pdf/SKILL.md': skill('name: PDF Tools') })[0]!.message).toMatch(/lowercase/);
  });
  it('flags a name that differs from the folder', () => {
    expect(check('skill-name', { 'skills/pdf/SKILL.md': skill('name: pdf-tools') })[0]!.message).toMatch(/folder `pdf`/);
  });
  it('accepts a matching name and a missing one', () => {
    expect(check('skill-name', { 'skills/pdf/SKILL.md': skill('name: pdf'), 'skills/b/SKILL.md': skill(goodDesc) })).toEqual([]);
  });
  it('fixes the name to the folder name', () => {
    expect(fixed('skill-name', { 'skills/pdf-tools/SKILL.md': skill('name: PDF Tools') }, 'skills/pdf-tools/SKILL.md')).toContain('name: pdf-tools\n');
  });
});

describe('required-fields', () => {
  it('requires name and description on subagents', () => {
    const f = check('required-fields', { '.claude/agents/a.md': skill('tools: Read') });
    expect(f.map((x) => x.message)).toEqual([expect.stringMatching(/`name`/), expect.stringMatching(/`description`/)]);
  });
});

describe('empty-file', () => {
  it('flags files with only frontmatter or comments', () => {
    expect(check('empty-file', { 'skills/x/SKILL.md': '---\nname: x\n---\n', 'CLAUDE.md': '<!-- todo -->\n' })).toHaveLength(2);
  });
});

describe('frontmatter-syntax (regressions from real repos)', () => {
  it('accepts the documented argument-hint style and downgrades recoverable YAML to a warning', () => {
    expect(check('frontmatter-syntax', { '.claude/commands/m.md': '---\ndescription: Modernize\nargument-hint: [system] [--source <path>]\n---\nGo.\n' })).toEqual([]);
    const f = check('frontmatter-syntax', { '.claude/agents/a.md': '---\nname: a\ndescription: Use when: reviewing\n---\nGo.\n' });
    expect(f).toEqual([expect.objectContaining({ severity: 'warn' })]);
  });
});

describe('unknown-frontmatter-field (regressions from real repos)', () => {
  it('suggests the right field when skill and subagent fields are mixed up', () => {
    const f = check('unknown-frontmatter-field', { 'skills/x/SKILL.md': skill('name: x\ntools: Read\nversion: 1.0'), '.claude/agents/a.md': skill('name: a\ndescription: d\nallowed-tools: Read') });
    expect(f).toEqual([
      expect.objectContaining({ file: '.claude/agents/a.md', message: expect.stringMatching(/Did you mean `tools`/) }),
      expect.objectContaining({ file: 'skills/x/SKILL.md', message: expect.stringMatching(/Did you mean `allowed-tools`/) }),
      expect.objectContaining({ file: 'skills/x/SKILL.md', severity: 'info' }),
    ]);
  });
});

describe('skill-name (regressions from real repos)', () => {
  it('fixes a short skill name without touching the key', () => {
    const files = { '.claude/skills/pdf-tools/SKILL.md': skill(`name: n\n${goodDesc}`) };
    expect(fixed('skill-name', files, '.claude/skills/pdf-tools/SKILL.md')).toContain('name: pdf-tools\n');
  });

  it('skips agent files inside test fixtures', () => {
    expect(check('skill-name', { 'tests/fixtures/x/SKILL.md': skill('name: Bad Name') })).toEqual([]);
  });
});

describe('unknown-tool', () => {
  const agent = (tools: string) => ({ '.claude/agents/r.md': `---\nname: r\ndescription: Reviews diffs. Use after code changes.\n${tools}\n---\nReview.\n` });

  it('reports wrong case and typos, and fixes the case', () => {
    const files = agent('tools: read, Grep, Bassh, mcp__github__get_pr, MyCustomTool');
    expect(check('unknown-tool', files).map((x) => x.message)).toEqual([expect.stringMatching(/`read`.*`Read`/), expect.stringMatching(/`Bassh`.*`Bash`/)]);
    expect(fixed('unknown-tool', files, '.claude/agents/r.md')).toContain('tools: Read, Grep, Bassh');
  });

  it('understands permission specifiers, YAML lists and legacy names', () => {
    expect(check('unknown-tool', { '.claude/skills/g/SKILL.md': skill(`name: g\n${goodDesc}\nallowed-tools: Bash(git add:*) Bash(git commit -m *), Read`) })).toEqual([]);
    expect(check('unknown-tool', agent('tools:\n  - Read\n  - Task\n  - KillShell\n  - WebFetch(domain:docs.x.dev)'))).toEqual([]);
    expect(check('unknown-tool', agent('tools:\n  - Read\n  - grep'))).toEqual([expect.objectContaining({ line: 6 })]);
  });
});

describe('invalid-field-value', () => {
  const agent = (front: string) => ({ '.claude/agents/r.md': `---\nname: r\ndescription: Reviews diffs. Use after code changes.\n${front}\n---\nReview.\n` });

  it('reports invalid enums, models and YAML 1.1 booleans', () => {
    const f = check('invalid-field-value', agent('model: sonet\npermissionMode: acceptAll\neffort: High\nbackground: yes\ncolor: magenta'));
    expect(f.map((x) => x.message)).toEqual([
      expect.stringMatching(/model: sonet.*`sonnet`/),
      expect.stringMatching(/permissionMode: acceptAll.*one of.*`acceptEdits`/),
      expect.stringMatching(/effort: High.*`high`/),
      expect.stringMatching(/background: yes.*true/),
      expect.stringMatching(/color: magenta.*one of/),
    ]);
    const out = fixed('invalid-field-value', agent('effort: High\nbackground: yes\nmodel: Opus'), '.claude/agents/r.md');
    expect(out).toContain('effort: high\nbackground: true\nmodel: opus\n');
  });

  it('accepts valid values and model IDs, and only notes other vendors', () => {
    for (const m of ['opus', 'inherit', 'sonnet[1m]', 'claude-opus-5-5', 'us.anthropic.claude-sonnet-5-v1:0', 'my-gateway/claude']) {
      expect(check('invalid-field-value', agent(`model: ${m}\neffort: xhigh\nisolation: worktree\nbackground: true`))).toEqual([]);
    }
    expect(check('invalid-field-value', agent('model: gpt-4o'))).toEqual([expect.objectContaining({ severity: 'info' })]);
    expect(check('invalid-field-value', { '.cursor/rules/a.mdc': '---\nalwaysApply: yes\n---\nUse tabs.\n' })).toHaveLength(1);
  });
});

describe('unknown-tool (regressions from real repos)', () => {
  it('fixes the tool entry, not text inside another entry', () => {
    const files = { '.claude/agents/r.md': '---\nname: r\ndescription: Reviews diffs. Use after code changes.\ntools: WebFetch(domain:read.dev), read\n---\nGo.\n' };
    expect(fixed('unknown-tool', files, '.claude/agents/r.md')).toContain('tools: WebFetch(domain:read.dev), Read\n');
  });
});

describe('legacy-cursorrules', () => {
  it('suggests moving .cursorrules, naming AGENTS.md when it is next to it', () => {
    expect(check('legacy-cursorrules', { '.cursorrules': 'Use tabs.\n', 'AGENTS.md': '# Repo\n\nUse tabs.\n' }).map((f) => f.message)).toEqual([
      "`.cursorrules` is Cursor's legacy rules file, and other agents read `AGENTS.md` next to it, so the two drift apart. Move what `AGENTS.md` is missing into it and delete `.cursorrules`.",
    ]);
    expect(check('legacy-cursorrules', { '.cursorrules': 'Use tabs.\n' })[0]?.severity).toBe('info');
  });
  it('says a .cursorrules inside .cursor/ is probably never loaded (supabase-js)', () => {
    expect(check('legacy-cursorrules', { '.cursor/.cursorrules': 'Use tabs.\n' })[0]?.message).toContain('not from `.cursor/`');
  });
  it('does not report modern Cursor rules', () => {
    expect(check('legacy-cursorrules', { '.cursor/rules/style.mdc': '---\nalwaysApply: true\n---\nUse tabs.\n', 'AGENTS.md': 'Use tabs.\n' })).toEqual([]);
  });
});

describe('frontmatter of other tools\' files', () => {
  it('flags unknown fields in Copilot, Windsurf and Cline files, with the field meant', () => {
    const f = check('unknown-frontmatter-field', {
      '.github/agents/a.agent.md': skill('description: Plans work\nmcpServers: {}'),
      '.github/prompts/b.prompt.md': skill('description: Review\nallowed-tools: [search]'),
      '.windsurf/rules/c.md': skill('trigger: glob\nglob: "*.ts"'),
      '.clinerules/d.md': skill('globs:\n  - "src/**"'),
    });
    expect(f.map((x) => `${x.file} ${x.message}`)).toEqual([
      expect.stringMatching(/^\.clinerules\/d\.md .*`paths`/),
      expect.stringMatching(/^\.github\/agents\/a\.agent\.md .*`mcp-servers`/),
      expect.stringMatching(/^\.github\/prompts\/b\.prompt\.md .*`tools`/),
      expect.stringMatching(/^\.windsurf\/rules\/c\.md .*`globs`/),
    ]);
  });
  it('notes the renamed prompt-file `mode` and fixes it', () => {
    const files = { '.github/prompts/r.prompt.md': skill('mode: agent\ndescription: Review') };
    const f = check('unknown-frontmatter-field', files);
    expect(f[0]).toMatchObject({ severity: 'info', message: expect.stringMatching(/renamed to `agent`/) });
    expect(fixed('unknown-frontmatter-field', files, '.github/prompts/r.prompt.md')).toMatch(/^---\nagent: agent\n/);
  });
  it('notes the retired `infer` of custom agents', () => {
    expect(check('unknown-frontmatter-field', { '.github/agents/a.agent.md': skill('description: Plans work\ninfer: false') })[0]!.message).toMatch(/retired/);
  });
  it('accepts the documented fields', () => {
    const files = {
      '.github/agents/a.agent.md': skill('name: planner\ndescription: Plans work\ntools: [read, search]\ntarget: vscode\nhandoffs:\n  - label: Build\n    agent: builder\n    prompt: Build it\nmcp-servers: {}\nuser-invocable: true'),
      '.github/prompts/b.prompt.md': skill('description: Review\nagent: ask\nmodel: GPT-5\nargument-hint: file'),
      '.windsurf/rules/c.md': skill('trigger: glob\nglobs: "*.ts"\ndescription: TS rules'),
      '.clinerules/d.md': skill('paths:\n  - "src/**"'),
    };
    expect(check('unknown-frontmatter-field', files)).toEqual([]);
    expect(check('invalid-field-value', files)).toEqual([]);
  });
  it('checks Windsurf triggers and custom agent targets', () => {
    const f = check('invalid-field-value', { '.windsurf/rules/c.md': skill('trigger: Always_On'), '.github/agents/a.agent.md': skill('description: Plans\ntarget: github') });
    expect(f.map((x) => x.message)).toEqual([expect.stringMatching(/`target: github`/), expect.stringMatching(/Use `always_on`/)]);
  });
});

describe('required-fields (Copilot custom agents)', () => {
  it('requires a description', () => {
    expect(check('required-fields', { '.github/agents/a.agent.md': skill('name: planner'), '.github/agents/b.agent.md': 'Plan the work.\n' })).toHaveLength(2);
  });
  it('accepts a description without a name', () => {
    expect(check('required-fields', { '.github/agents/a.agent.md': skill('description: Plans multi-step work') })).toEqual([]);
  });
});
