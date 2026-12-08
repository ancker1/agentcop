# agentcop for Claude Code

agentcop lints the files that instruct AI agents: `CLAUDE.md`, `AGENTS.md`, skills, subagents, slash commands, Claude Code rules, Cursor and Copilot rules, Claude Code settings and hooks, and MCP config. This plugin runs it while Claude works, so a broken link, a misspelled frontmatter field or a hook script that doesn't exist is caught in the same turn that introduced it.

## What it adds

- **A hook** that runs after each Write or Edit. When the edited file is an agent file or agent config, it lints that file and hands any errors and warnings back to Claude, which fixes them before moving on. Info-level findings are not reported, and the hook never blocks an edit.
- **An `/agentcop` skill** that lints the whole repository and works through the findings, errors first.

## What it runs, fetches and sends

- After every Write or Edit, the hook runs `node hooks/filter.mjs`, which only looks at the edited file's path. For a source file or anything else agentcop never lints, it stops there.
- For an agent file, it runs `npx --yes agentcop@<version> hook`, with the version pinned in `.claude-plugin/plugin.json`. The first time, npm downloads that exact version of the [agentcop package](https://www.npmjs.com/package/agentcop) and its four dependencies (`yaml`, `picomatch`, `mdast-util-from-markdown` and `smol-toml`) from the npm registry; later runs use npm's cache. `--yes` only skips npm's "install this package?" prompt.
- agentcop reads files in the repository and writes nothing (the hook never uses `--fix`). It makes no network requests of its own and sends no data anywhere: no telemetry, no API calls, no model calls.
- The skill runs the same pinned `npx --yes agentcop@<version>` command, and `--fix` only when Claude decides to apply fixes, which shows up as file edits like any other.

If npm or Node is missing or offline, the hook exits quietly and the edit goes ahead.

## Requirements

Node 22.18 or later, and npm. Source, rules and documentation: <https://github.com/ancker1/agentcop>. License: MIT.
