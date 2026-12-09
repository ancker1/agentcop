# Changelog

## Unreleased

- **More tools' instruction files.** agentcop now reads Windsurf (Devin Desktop) rules in `.windsurf/rules/` and `.devin/rules/`, Cline rules in `.clinerules/` and `.cline/rules/` (and a `.clinerules` file), VS Code prompt files (`.github/prompts/*.prompt.md`), Copilot custom agents (`.github/agents/*.agent.md` and the older `.chatmode.md`), and Gemini CLI custom commands (`.gemini/commands/**/*.toml`). The existing rules cover their frontmatter: unknown and misspelled fields, invalid `trigger` and `target` values, patterns that match no files, prompt-file `mode` (renamed to `agent`, which `--fix` applies) and the retired `infer`, and the description a custom agent needs. `file-token-budget` reports Windsurf's 12,000-character limit for a rule file and Copilot's 30,000-character limit for an agent's prompt.
- New rule `windsurf-rule-activation`: a `trigger: glob` rule without `globs`, or a `trigger: model_decision` rule without a `description`, never loads.
- New rule `cline-rule-paths`: Cline reads `paths` only as a list, so `paths: "src/**"` loads the rule everywhere, and `paths: []` never loads it.
- New rule `gemini-command`: a command without a `prompt` (Gemini CLI skips the file), keys it ignores, `!{...}` or `@{...}` blocks whose braces don't balance, and `@{path}` to files that don't exist.
- New rule `unknown-setting`: misspelled keys in Claude Code settings, Codex's `config.toml` and Gemini CLI's `settings.json`, Claude Code options that only work in `~/.claude.json`, keys Codex ignores in a project's config (`model_provider`, `notify`, `profile`...), Gemini CLI settings in the flat format it no longer reads, and deprecated settings such as `includeCoAuthoredBy`.
- New rule `invalid-setting-value`: Codex values that stop it at startup (`sandbox_mode = "workspace_write"`, `approval_policy = "untrusted"`), a `statusLine` without `"type": "command"`, `disableBypassPermissionsMode` set to anything but `"disable"`, and status line, `apiKeyHelper` and other command settings that run scripts missing from the repo.
- `permission-rule` reports rules Claude Code never matches: path rules for `Write`, `Glob` and `Grep` (it checks `Edit(...)` and `Read(...)`), `mcp__` rules with parentheses, and rules on a tool's main field like `Bash(command:rm *)`. It also reports allow and ask rules that a deny or ask rule overrules, since deny is checked first. `defaultMode` `auto` and `bypassPermissions` now get a note that they have no effect in project or local settings.
- Fixed: agentcop crashed on a repo with a folder named `constructor`. `unknown-script` no longer reports all-caps placeholders such as `bun run X`. A `description` field where a file kind has none is an info note, like `author` and `tags`, instead of a warning.
- Vendor data: the tools `ReportFindings`, `SendFeedback`, `ShareOnboardingGuide`, `SubagentHandback` and `propose_skills`, the `PreSkillShellCommand` hook event, and `TaskOutput` as a removed tool.
- For contributors: `scripts/corpus.ts` lints a corpus of real repos pinned to commits and shows every finding a change adds or removes; `scripts/check-upstream.ts`, run by the manual `upstream` workflow, compares the vendor data with the Claude Code docs and the Codex and Gemini CLI schemas.

## 0.2.0

- **MCP config of other tools.** `mcp-server` and `config-syntax` now check `.cursor/mcp.json`, `.vscode/mcp.json`, `.gemini/settings.json` and `.codex/config.toml` as well as `.mcp.json`: servers that cannot start, servers under another tool's key (`mcpServers` in VS Code, which reads `servers`), Codex servers with both `command` and `url`, scripts that don't exist (including `${workspaceFolder}/...` paths), and variables the tool doesn't expand (`${env:TOKEN}` or `${input:id}` in `.mcp.json`, a VS Code `${input:id}` with no matching input). `secret` covers these files too. Codex's config is read with `smol-toml`, a new dependency with no dependencies of its own.
- New rule `agents-md-ignored`: an `AGENTS.md` that Claude Code never reads, because a `CLAUDE.md` beside or above it takes its place and does not import it. That includes per-package `AGENTS.md` files under a root `CLAUDE.md` that is just `@AGENTS.md`, a common monorepo layout. The message counts the lines Claude misses; a `CLAUDE.md` that only links to `AGENTS.md` is info.
- New rule `skill-missing-file`: `${CLAUDE_SKILL_DIR}` and `${CLAUDE_PLUGIN_ROOT}` paths that are not in the skill or plugin, skill variables Claude Code doesn't substitute (`${CLAUDE_SKILL_ROOT}`), and scripts a plugin or marketplace skill runs from the repo instead of shipping.
- New rule `skill-unreferenced-file` (info): Markdown files in a skill's folder that neither SKILL.md nor its other files mention, so Claude never reads them.
- **pre-commit**: the hook also runs on Claude Code settings and MCP config, and no longer passes reference files inside `.claude/skills/` to agentcop, which linted them as instructions. The README shows the full `.pre-commit-config.yaml` entry.
- **GitHub Action**: writes the score and the top findings, linked to their lines, to the job summary (`summary: false` turns it off).

## 0.1.3

- **Claude Code settings, hooks and MCP servers.** agentcop now reads `.claude/settings.json`, `.claude/settings.local.json`, `.mcp.json` and plugin `hooks/hooks.json`, with four new rules: `config-syntax` (invalid JSON, which makes Claude Code skip the file), `hook-config` (event names in the wrong case, hooks in the old flat format, matchers that match no tool or are not valid regular expressions, hook scripts that don't exist), `permission-rule` (tool names that never match, which turns a deny rule into one that protects nothing; `Bash` or `bypassPermissions` in shared settings) and `mcp-server` (servers with no command or URL, servers outside `mcpServers`, the deprecated SSE transport, server scripts that don't exist). `secret` also checks shared settings and `.mcp.json`. On the 40 config files in the 48-repo corpus they report nothing; with the hook scripts removed they find every missing one.
- **Editors**: `agentcop lsp` is a language server with diagnostics as you type and quick fixes. The [agentcop extension](https://marketplace.visualstudio.com/items?itemName=ancker1.agentcop) for VS Code (also on [Open VSX](https://open-vsx.org/extension/ancker1/agentcop)) wraps it. `lint()` takes `contents` for unsaved text.
- The plugin has an icon, and passes `claude plugin validate --profile directory --strict`.
- `--official` runs `claude plugin validate` and `skills-ref validate` when they are installed and merges their findings into the report.
- **Where did it move?** `broken-link` and `broken-path-reference` now suggest where a missing file went, by finding the file with the same name whose folders match best. `--fix` rewrites the link when that file is the only one of its name in the repo. It finds the right file for the bugs fixed upstream in Astro and trigger.dev.
- New rule `scope-matches-nothing`: Claude Code rule `paths`, Cursor `globs` and Copilot `applyTo` patterns that match no files, so the instructions never load. Each file is read the way its own tool reads it: Claude Code like `.gitignore` from the folder that holds `.claude/`, Copilot both as VS Code and as GitHub.com do, and Cursor from the nested folder or the root. It warns only when no reading matches, and adds an info note for an `applyTo` that works in VS Code but not on GitHub.com.
- New rule `legacy-cursorrules` (info): suggests moving `.cursorrules` into `AGENTS.md` or `.cursor/rules/`.
- **Claude Code plugin**: lints each agent file as Claude edits it and hands the problems back, plus an `/agentcop` skill. Install with `/plugin marketplace add ancker1/agentcop`. The hook is also available on its own as `agentcop hook`.
- Markdown is now parsed with `mdast-util-from-markdown` instead of regular expressions, so links with nested brackets, titles or parentheses, code blocks indented in lists, and code spans across lines are read as the tools read them. Reference definitions are checked only when a link uses them.
- Glob patterns are matched with picomatch, which adds `[abc]` brackets. A leading `/` in `ignore` patterns now anchors to the root, as in `.gitignore`.
- **Requires Node 22.18 or later** (Node 20 is end of life). CI tests Node 22, 24 and 26. The GitHub Action uses the runner's Node when it is 22.18 or later, and installs Node 22 otherwise.
- New rule `unknown-disable-rule`: disable comments that name a rule that does not exist, with a suggestion for typos.
- Disable comments shown in code blocks or inline code no longer take effect, and `agentcop-disable-file` disables the whole file.
- Setting a rule to its default severity to pass options keeps each finding's own severity. Option values are checked against the type of their default.
- `--fix` keeps mixed line endings and byte-order marks as they were.
- In very large repos, where the path index stops early, "does this file exist anywhere" checks give the benefit of the doubt instead of reporting false positives.
- The CLI rejects files outside the current folder instead of linting nothing. `--json-file` and `--sarif-file` write extra reports from the same run.
- GitHub Action: a single lint run, pinned to the action's own release, which keeps the runner's Node when it is new enough, writes SARIF outside the checkout and takes a `config` input.
- JSON output has a `schemaVersion` and gives each fix as line and column ranges, for editors. SARIF results have `partialFingerprints`, so code scanning keeps tracking an alert when lines above it move.
- The always-loaded total counts imported files without their frontmatter, and follows imports inside imported files, as Claude Code does.
- **API**: custom rules passed to `lint(root, { rules })` work, with config and options. Rules can declare `meta.kinds` and implement `checkFile(ctx)`, which runs once per matching file and reports on it by default; `check(ctx)` remains for rules that compare files. A rule that crashes is reported against the file it crashed on.

## 0.1.2

Checked against 23 more popular repos (React, VS Code, Next.js, Grafana, Storybook and others). Every false positive found there is fixed and has a regression test.

- Skills in `.agents/skills/`, the shared cross-tool folder, are now linted. Repos that symlink `.claude/skills` to it were not checked at all before.
- Symlinks checked out as small text files (Windows without symlink support) are followed, and a `CLAUDE.md` stub pointing at `AGENTS.md` is not linted twice.
- `unknown-script`: make targets are checked against the Makefile next to the file and every Makefile in the repo, not only the root one. Comments in code blocks, pnpm's own commands (`pnpm dedupe`) and script families (`npm run watch:*`) are no longer read as missing scripts.
- `broken-link`: accepts links that work from the repo root, files generated from a template next to them (`x.md.j2`), angle-bracket targets with parentheses, and skips site URLs (`/docs/app/glossary`), GitHub-relative links (`../blob/main/…`) and placeholders.
- `broken-path-reference`: skips paths in another package or repo ("inside that installed package") and other tools' instruction files named in a list.

## 0.1.1

- `duplicate-content` no longer offers `--fix` for repeats within a file. Deleting a copy could remove a step from an alternative path, as in Anthropic's `doc-coauthoring` skill.
- `duplicate-content` skips a step repeated under separate "If …:" paths, and reports a repeat in another section as info instead of a warning.
- `broken-path-reference` skips paths the text says are optional ("when it is on disk", "if present") or deleted ("(deleted)", "never re-add").

## 0.1.0

First release.

- 24 rules across structure, triggering, token budget, stale references, consistency, style and safety.
- Finds Claude Code, AGENTS.md, Agent Skills, Cursor, Copilot, Gemini CLI and Windsurf instruction files.
- `--fix` for field typos, tool-name case, enum values, skill names, package-manager commands and repeated paragraphs.
- Tuned against 25 popular open-source repos to keep false positives out.
- Pretty, JSON and SARIF output; context health score and README badge.
- GitHub Action and pre-commit hook.
