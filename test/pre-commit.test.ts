import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const hooks = parse(readFileSync(new URL('../.pre-commit-hooks.yaml', import.meta.url), 'utf8')) as { id: string; entry: string; files: string; language: string }[];
const hook = hooks.find((h) => h.id === 'agentcop')!;
// pre-commit matches `files` with Python's re.search; this pattern uses syntax JavaScript reads the same way.
const matches = (p: string) => new RegExp(hook.files).test(p);

describe('pre-commit hook', () => {
  it('runs the agentcop binary as a node hook', () => {
    expect(hook).toMatchObject({ entry: 'agentcop', language: 'node' });
  });
  it('matches agent files and agent config', () => {
    for (const p of ['CLAUDE.md', 'packages/a/AGENTS.md', 'GEMINI.md', 'CLAUDE.local.md', '.cursorrules', '.windsurfrules', 'skills/pdf/SKILL.md', '.claude/agents/r.md', '.claude/commands/c.md', '.claude/rules/x.md', '.claude/settings.json', '.cursor/rules/a.mdc', '.cursor/mcp.json', '.github/copilot-instructions.md', '.github/instructions/ts.instructions.md', '.mcp.json', '.vscode/mcp.json', '.gemini/settings.json', '.codex/config.toml', '.clinerules', '.clinerules/style.md', '.cline/rules/a.txt', '.windsurf/rules/a.md', '.devin/rules/b.md', '.github/prompts/r.prompt.md', '.github/agents/p.agent.md', '.github/chatmodes/p.chatmode.md', '.gemini/commands/git/commit.toml']) {
      expect(matches(p), p).toBe(true);
    }
  });
  it('does not match other Markdown or JSON, which the CLI would lint as instructions', () => {
    for (const p of ['README.md', 'docs/agents.md', 'docs/CLAUDE.md.bak', 'package.json', '.vscode/settings.json', 'skills/pdf/references/forms.md', '.claude/skills/x/references/a.md', '.clinerules/workflows/release.md', '.github/agents/README.md', '.github/prompts/notes.md', '.gemini/commands/README.md']) {
      expect(matches(p), p).toBe(false);
    }
  });
});
