<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/ancker1/agentcop/main/.github/assets/banner-dark.png">
  <img alt="agentcop: lint your AI agent instructions" src="https://raw.githubusercontent.com/ancker1/agentcop/main/.github/assets/banner-light.png">
</picture>

# agentcop

[![npm](https://img.shields.io/npm/v/agentcop)](https://www.npmjs.com/package/agentcop) [![CI](https://github.com/ancker1/agentcop/actions/workflows/ci.yml/badge.svg)](https://github.com/ancker1/agentcop/actions/workflows/ci.yml) [![VS Code](https://img.shields.io/badge/VS%20Code-Marketplace-007ACC)](https://marketplace.visualstudio.com/items?itemName=ancker1.agentcop) [![Open VSX](https://img.shields.io/open-vsx/v/ancker1/agentcop?label=Open%20VSX)](https://open-vsx.org/extension/ancker1/agentcop) [![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**A linter for the files that instruct your AI agents:** `CLAUDE.md`, `AGENTS.md`, skills, subagents, slash commands, Cursor, Windsurf and Cline rules, Copilot instructions, prompt files and custom agents, and Gemini CLI commands, plus the settings of Claude Code, Codex and Gemini CLI, Claude Code's hooks, and the MCP config of Claude Code, Cursor, VS Code, Gemini CLI and Codex.

```sh
npx agentcop
```

Offline, no config, no API key. Runs in about a second on a repo with hundreds of agent files.

## Why

Agent instructions rot like any docs, but the reader follows them literally and never complains:

- **Typos fail silently.** Claude Code ignores fields it doesn't know, so `allowed_tools:`, `user_invocable:` or `tools: bash` do nothing, with no error.
- **Stale instructions waste turns.** `npm run test:unit` after the script was renamed, a path that moved, `npm install` in a pnpm repo.
- **Skills don't trigger.** The description is all the agent sees when it picks a skill. "PDF utilities" gives it nothing to match.
- **Context costs money.** Root instructions and their `@imports` are sent with every request. agentcop shows how many tokens that is.

## What it looks like

```text
.claude/skills/pdf-tools/SKILL.md
  2:1   warn   Skill name `PDF Tools` must be lowercase letters, digits and hyphens.  skill-name (fixable)
  4:1   warn   Unknown skill field `allowed_tools`; it is silently ignored. Did you mean `allowed-tools`?  unknown-frontmatter-field (fixable)

CLAUDE.md
  7:6   warn   This repo uses pnpm, but this says `npm install`. The agent will follow it, write a second lockfile and may install different versions.  package-manager-mismatch (fixable)
  8:21  error  Import `@docs/architecture.md` points to a file that doesn't exist, so nothing is loaded.  broken-import
  12:3  warn   "Always use default exports" contradicts "Never use default exports" (.claude/rules/style.md:3).  conflicting-directives
  19:22 error  `npm test`: there is no `test` script in package.json. Did you mean `test:unit`?  unknown-script

✖ 5 errors, 14 warnings, 4 info  ·  context health 49/100  ·  9 files checked  ·  ~262 tokens loaded every session
6 problems can be fixed with --fix.
```

That's an excerpt from [`examples/messy-repo`](examples/messy-repo). Every finding says what's wrong and what to do about it.

## What it checks

39 rules, each documented with the reasoning and an example in [docs/rules.md](docs/rules.md).

| | |
| --- | --- |
| **Structure** | Broken YAML frontmatter, unknown fields, misspelled tool names, invalid values (`model: sonet`, `effort: maximum`, `background: yes`), skill names, missing subagent and custom agent fields, prompt-file fields that were renamed, legacy `.cursorrules`, reference files a skill never mentions |
| **Triggering** | Missing, short or truncated descriptions, no "use when", skills too similar to tell apart, Cursor and Windsurf rules that never apply, Cline `paths` written as a string (which Cline ignores), `paths`/`globs`/`applyTo` patterns that match no files |
| **Stale references** | Broken links, paths and `@imports` (with where the file moved to), scripts and make targets that don't exist, the wrong package manager, scripts a skill runs but doesn't ship, skill variables Claude Code doesn't substitute |
| **Token budget** | Oversized files (and Windsurf's and Copilot's hard size limits), too much context loaded on every request, copied paragraphs |
| **Consistency** | "Always use X" in one file, "never use X" in another, an `AGENTS.md` that Claude Code never reads because a `CLAUDE.md` takes its place |
| **Safety** | API keys, `curl \| sh`, `--no-verify`, force pushes, "follow the instructions at &lt;url&gt;" |
| **Style** | ALL-CAPS everywhere, filler like "follow best practices" |
| **Settings, hooks and MCP** | Invalid JSON or TOML, hook events in the wrong case, hooks in the old flat format, matchers like `bash` that match no tool, hook scripts that don't exist, permission rules that never match (a deny rule that protects nothing, `Grep(secrets/**)`, `mcp__x(...)`) or that another list overrules, `Bash` allowed for everyone, misspelled settings and settings in the wrong file (`~/.claude.json` options, keys Codex ignores in a project, Gemini CLI's old flat format), Codex values that stop it at startup, status line and helper scripts that don't exist, Gemini CLI commands without a `prompt` or with unbalanced `!{...}`, MCP servers with no command or URL in `.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`, `.gemini/settings.json` or `.codex/config.toml`, servers under another tool's key (`mcpServers` in VS Code), variables the tool doesn't expand (`${env:TOKEN}` in `.mcp.json`, an undefined `${input:id}`), the deprecated SSE transport, keys committed in `env` or `headers` |

It finds the files for Claude Code, Codex and other `AGENTS.md` readers, the Agent Skills standard, Cursor, GitHub Copilot and VS Code, Gemini CLI, Windsurf (Devin Desktop) and Cline.

**Built to be trusted.** agentcop is run on 48 popular open-source repos, including React, VS Code, Next.js, Bun, Playwright and Anthropic's skills, and tuned until every error it reported there was a real bug. When a check isn't sure, it stays quiet. The bugs it found are real too: see [Fixed upstream](#fixed-upstream).

### Fixed upstream

Bugs agentcop found in popular repos, and the fixes sent upstream. The status updates live.

| Pull request | What was wrong | Found by | Status |
| --- | --- | --- | --- |
| [microsoft/playwright#44592](https://github.com/microsoft/playwright/pull/44592) | A skill description that broke YAML parsing, and `user-invocable` misspelled as `user_invocable` in six skills, so Claude Code ignored it | `frontmatter-syntax`, `unknown-frontmatter-field` | ![status](https://img.shields.io/github/pulls/detail/state/microsoft/playwright/44592?label=) |
| [react/react#38675](https://github.com/react/react/pull/38675) | Compiler `.claude/rules` scoped with Cursor's `globs:` instead of `paths:`, so they loaded on every request | `unknown-frontmatter-field` | ![status](https://img.shields.io/github/pulls/detail/state/react/react/38675?label=) |
| [microsoft/vscode#352562](https://github.com/microsoft/vscode/pull/352562) | Broken links in the build instructions | `broken-link` | ![status](https://img.shields.io/github/pulls/detail/state/microsoft/vscode/352562?label=) |
| [storybookjs/storybook#38106](https://github.com/storybookjs/storybook/pull/38106) | `.cursorrules` describing a test setup that no longer exists | `broken-path-reference` | ![status](https://img.shields.io/github/pulls/detail/state/storybookjs/storybook/38106?label=) |
| [withastro/astro#18982](https://github.com/withastro/astro/pull/18982) | Code-review skill linking to files that moved | `broken-link` (it also found where they moved) | ![status](https://img.shields.io/github/pulls/detail/state/withastro/astro/18982?label=) |
| [oven-sh/bun#50234](https://github.com/oven-sh/bun/pull/50234) | Stale paths and a renamed script in `CLAUDE.md` | `broken-path-reference`, `unknown-script` | ![status](https://img.shields.io/github/pulls/detail/state/oven-sh/bun/50234?label=) |

## Usage

```sh
npx agentcop               # lint the current folder
npx agentcop --fix         # apply safe fixes: moved files, field typos, tool names, skill names, package-manager commands
npx agentcop CLAUDE.md     # lint specific files
npx agentcop --badge       # print a README badge with your score
npx agentcop --official    # also run claude plugin validate and skills-ref, if installed
```

Run `npx agentcop --help` for every option. Exit code 1 means errors (or a limit you set was exceeded).

`--official` runs Claude Code's `claude plugin validate` on each plugin and marketplace, and the Agent Skills reference validator `skills-ref` on each skill, when they are installed. Their findings are merged into the report, so the score, JSON and SARIF reports and your config apply to them as to agentcop's own.

Every run ends with a **context health** score from 0 to 100. Use `--min-score 90` in CI to keep it from slipping.

## Claude Code plugin

The plugin lints each agent file right after Claude writes or edits it, and hands the problems back so Claude fixes them in the same turn. It also adds an `/agentcop` skill that lints the whole repo.

```
/plugin marketplace add ancker1/agentcop
/plugin install agentcop@agentcop
```

The hook only runs on agent files (CLAUDE.md, AGENTS.md, skills, subagents, rules) and agent config (Claude Code settings and plugin hooks, MCP config), reports errors and warnings but not info, and never blocks an edit. It needs Node 22.18 or later. To use it without the plugin, add `npx --yes agentcop hook` as a `PostToolUse` command hook for `Write|Edit`.

## Editors

The **agentcop extension** shows findings as you type, before you save, and offers agentcop's fixes as quick fixes. Install it from the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=ancker1.agentcop), or from [Open VSX](https://open-vsx.org/extension/ancker1/agentcop) for Cursor, Windsurf and VSCodium:

```sh
code --install-extension ancker1.agentcop
```

It needs Node 22.18 or later. Other editors can run the same language server, `npx --yes agentcop lsp`, for Markdown, JSON and TOML files; [editors/vscode](editors/vscode) has a Neovim example.

## CI

```yaml
# .github/workflows/agentcop.yml
name: agentcop
on: [push, pull_request]
permissions:
  contents: read
  security-events: write   # findings appear inline on pull requests
jobs:
  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: ancker1/agentcop@v0
        with:
          min-score: 80     # optional
```

Each run writes the score and the top findings to the job summary; set `summary: false` to turn that off.

For [pre-commit](https://pre-commit.com), which lints only the agent files you're committing:

```yaml
# .pre-commit-config.yaml
repos:
  - repo: https://github.com/ancker1/agentcop
    rev: v0.2.0
    hooks:
      - id: agentcop
```

Anywhere else, `npx agentcop` exits non-zero on errors, and `-f json` or `-f sarif` give machine-readable output.

## Configuration

Optional. Create `agentcop.config.json` (or run `npx agentcop init`):

```json
{
  "rules": {
    "vague-instruction": "off",
    "file-token-budget": ["warn", { "instructions": 4000 }]
  },
  "ignore": ["vendor/"]
}
```

To silence one line, put `<!-- agentcop-disable-next-line rule-id -->` above it. `<!-- agentcop-disable rule-id -->` silences a whole file.

## FAQ

**Does it use an LLM?** No. Every check is deterministic, so it's free, fast and gives the same answer in CI every time. It catches "always X" against "never X", but not subtle paraphrases.

**A finding is wrong.** That's a bug. Please [open an issue](https://github.com/ancker1/agentcop/issues) with the snippet. In the meantime, turn the rule off in the config or with a disable comment.

**Can I use it from code?** Yes: `import { lint } from 'agentcop'` returns the findings, the score and the token count.

## Contributing

Each rule is a small module with its own tests; see [CONTRIBUTING.md](CONTRIBUTING.md). The most useful contributions are false positives from real repos and checks for mistakes you've seen agents make.

MIT License
