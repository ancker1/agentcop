import { describe, expect, it } from 'vitest';
import { check } from '../helpers.ts';

const skill = (body: string, name = 'pdf') => `---\nname: ${name}\ndescription: Use when filling PDF forms.\n---\n\n${body}\n`;
const msgs = (id: string, files: Record<string, string>) => check(id, files).map((f) => `${f.severity} ${f.file}:${f.line} ${f.message}`);

describe('skill-missing-file', () => {
  it('reports a ${CLAUDE_SKILL_DIR} path that is not in the skill folder', () => {
    const files = { 'skills/pdf/SKILL.md': skill('Run `python "${CLAUDE_SKILL_DIR}/scripts/fill.py" form.pdf`.\nThen `${CLAUDE_SKILL_DIR}/scripts/ok.sh`.'), 'skills/pdf/scripts/ok.sh': '' };
    expect(msgs('skill-missing-file', files)).toEqual([expect.stringMatching(/^warn skills\/pdf\/SKILL\.md:6 `\$\{CLAUDE_SKILL_DIR\}\/scripts\/fill\.py` is not in the skill's folder/)]);
  });
  it('reports a ${CLAUDE_PLUGIN_ROOT} path that is not in the plugin', () => {
    const files = { 'p/.claude-plugin/plugin.json': '{"name":"p"}', 'p/skills/pdf/SKILL.md': skill('Run `node ${CLAUDE_PLUGIN_ROOT}/bin/cli.js` and `${CLAUDE_PLUGIN_ROOT}/bin/ok.js`.'), 'p/bin/ok.js': '' };
    expect(msgs('skill-missing-file', files)).toEqual([expect.stringMatching(/`\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/cli\.js` is not in the plugin \(`p`\)/)]);
  });
  it('reports skill variables Claude Code does not substitute (sentry-javascript)', () => {
    expect(msgs('skill-missing-file', { 'skills/scan/SKILL.md': skill('Run `uv run ${CLAUDE_SKILL_ROOT}/scripts/scan_skill.py`.', 'scan'), 'skills/scan/scripts/scan_skill.py': '' })).toEqual([
      expect.stringMatching(/^warn .*`\$\{CLAUDE_SKILL_ROOT\}` is not a variable Claude Code substitutes.*`\$\{CLAUDE_SKILL_DIR\}`/),
    ]);
  });
  it('reports a script a distributed skill runs from the repo instead of shipping it', () => {
    const files = { '.claude-plugin/marketplace.json': '{}', 'skills/pdf/SKILL.md': skill('```bash\npython scripts/fill.py form.pdf\n```'), 'scripts/fill.py': '' };
    expect(msgs('skill-missing-file', files)).toEqual([expect.stringMatching(/^warn skills\/pdf\/SKILL\.md:7 `scripts\/fill\.py` is not in the skill's folder.*repo root.*installed/)]);
  });
  it('accepts scripts that ship with the skill, and scripts of the user\'s project', () => {
    const body = '```bash\npython scripts/fill.py form.pdf\npython your_automation.py\npython scripts/train.py\n```';
    expect(check('skill-missing-file', { '.claude-plugin/marketplace.json': '{}', 'skills/pdf/SKILL.md': skill(body), 'skills/pdf/scripts/fill.py': '' })).toEqual([]);
  });
  it('leaves project skills, which run in this repo, to broken-path-reference', () => {
    expect(check('skill-missing-file', { '.claude/skills/pdf/SKILL.md': skill('Run `python scripts/fill.py`.'), 'scripts/fill.py': '' })).toEqual([]);
  });
});

describe('skill-unreferenced-file', () => {
  it('reports a reference file that nothing in the skill mentions', () => {
    const files = { 'skills/pdf/SKILL.md': skill('For form fields, read [forms.md](references/forms.md).'), 'skills/pdf/references/forms.md': 'x', 'skills/pdf/references/api.md': 'x' };
    expect(msgs('skill-unreferenced-file', files)).toEqual([expect.stringMatching(/^info skills\/pdf\/SKILL\.md:1 `references\/api\.md` .*SKILL\.md never mentions it/)]);
  });
  it('counts mentions from other files of the skill, and by name', () => {
    const files = {
      'skills/pdf/SKILL.md': skill('See `references/forms.md` for fields.'),
      'skills/pdf/references/forms.md': 'Advanced cases are in advanced.md.',
      'skills/pdf/references/advanced.md': 'x',
      'skills/pdf/README.md': 'For humans.',
      'skills/pdf/LICENSE.md': 'MIT',
    };
    expect(check('skill-unreferenced-file', files)).toEqual([]);
  });
});

describe('skill-missing-file (regressions from real repos)', () => {
  it('reports an unknown skill variable once per file (sentry-javascript)', () => {
    const body = 'Run `uv run ${CLAUDE_SKILL_ROOT}/scripts/a.py`.\n\nThen `uv run ${CLAUDE_SKILL_ROOT}/scripts/b.py`.';
    expect(check('skill-missing-file', { 'skills/scan/SKILL.md': skill(body, 'scan') })).toHaveLength(1);
  });
  it('leaves repo scripts alone in skills that are not in a plugin or marketplace (prisma, TanStack router)', () => {
    expect(check('skill-missing-file', { 'skills-contrib/publish/SKILL.md': skill('Run `node scripts/set-version.ts`.', 'publish'), 'scripts/set-version.ts': '' })).toEqual([]);
  });
});

describe('skill-unreferenced-file (regressions from real repos)', () => {
  it('counts a folder written as a path as mentioning its files (n8n, anthropics/skills)', () => {
    const files = {
      'skills/ui/SKILL.md': skill('Load each reference `*.md` from `/references`. Templates are in `shared/quickstarts/`.', 'ui'),
      'skills/ui/references/a11y.md': 'x',
      'skills/ui/shared/quickstarts/bug-hunter.md': 'x',
    };
    expect(check('skill-unreferenced-file', files)).toEqual([]);
  });
  it('reports several unmentioned files in one folder once (lobe-chat)', () => {
    const files = { 'skills/ux/SKILL.md': skill('Audit the page.', 'ux'), 'skills/ux/examples/a.md': 'x', 'skills/ux/examples/b.md': 'x', 'skills/ux/examples/c.md': 'x' };
    expect(check('skill-unreferenced-file', files).map((f) => f.message)).toEqual([expect.stringMatching(/^`examples\/` \(3 files\) are in the skill's folder/)]);
  });
});

describe('skill-unreferenced-file (rule names)', () => {
  it('counts a distinctive file name without its extension as a mention (vercel react-best-practices in cal.com)', () => {
    const files = { 'skills/react/SKILL.md': skill('- `async-parallel` - Use Promise.all', 'react'), 'skills/react/rules/async-parallel.md': 'x', 'skills/react/rules/api.md': 'x' };
    expect(check('skill-unreferenced-file', files).map((f) => f.message)).toEqual([expect.stringMatching(/^`rules\/api\.md`/)]);
  });
});
