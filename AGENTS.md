# agentcop

A linter for AI agent instruction files (CLAUDE.md, AGENTS.md, skills, subagents, Cursor, Windsurf and Cline rules, Copilot instructions, prompt files and custom agents) and agent config: the settings of Claude Code, Codex (`.codex/config.toml`) and Gemini CLI, Claude Code's plugin hooks, Gemini CLI commands (`.gemini/commands/*.toml`), and the MCP config of Claude Code (`.mcp.json`), Cursor, VS Code, Gemini CLI and Codex. Codex config and Gemini commands are TOML; the rest is JSON. TypeScript on Node 22.18 or later. Runtime dependencies: `yaml`, `picomatch`, `mdast-util-from-markdown` and `smol-toml`; add another only when there is no small way around it.

## Commands

- `npm test` runs the vitest suite. Run it after every change.
- `npm run typecheck` must pass. The project uses strict mode, `noUncheckedIndexedAccess` and `noUnusedLocals`.
- `npm run docs` regenerates `docs/rules.md` from rule metadata. Run it whenever a rule's text, options or kinds change; CI fails if it is out of date.
- `node src/cli.ts examples/messy-repo` runs the CLI from source without building.
- `node scripts/corpus.ts` lints the pinned corpus of real repos (`scripts/corpus/repos.json`) and diffs the findings with `scripts/corpus/baseline.tsv`. Run it after changing a rule, review every new and gone finding, then rerun with `--update` and commit the baseline.
- `node scripts/check-upstream.ts` compares `src/data/vendors.ts` with the tools' docs and schemas (the manually run `upstream` workflow does the same).

## Layout

- `src/project.ts` finds and classifies agent files and builds the path index; `src/configfile.ts` classifies and parses the config files (JSON, and TOML for Codex config and Gemini commands), with source positions, and names the tool that reads each kind (`CONFIG_KINDS`; `isToml` says which are TOML); `src/parse.ts` and `src/markdown.ts` parse frontmatter and Markdown.
- `src/lint.ts` runs rules, applies fixes and handles disable comments (parsed in `src/suppress.ts`). `src/config.ts` loads and validates config.
- `src/rules/` holds the rules, one file per topic (structure, triggering, budget, links, paths, commands, scope, consistency, style, safety, config, packaging). `src/rules/official.ts` wraps the external validators that `--official` runs; they are not in the default rule list. `src/rules/references.ts` has helpers shared by the reference rules. Register new rules in `src/rules/index.ts`.
- `src/data/` holds what other tools accept: frontmatter fields, tool names, models, hook events, permission modes, MCP transports, package manager commands. Update the "Last verified" line when you check them against upstream docs; `scripts/check-upstream.ts` finds what changed.
- `src/formatters.ts` writes the text, JSON and SARIF output; `src/hook.ts` is the Claude Code hook behind `agentcop hook`; `src/lsp.ts` is the language server behind `agentcop lsp`.
- `editors/vscode/` is a VS Code client for the language server. It is not built or tested in CI; its pinned agentcop version must match `package.json` (a test checks this).
- `plugin/` is the Claude Code plugin; `.claude-plugin/marketplace.json` lists it. `node scripts/make-icon.ts` redraws its icon. Its pinned version must match `package.json` (a test checks this).
- `test/rules/<topic>.test.ts` mirrors `src/rules/`, with a `describe` per rule: a case that triggers it and a realistic case that must not. Regressions from real repos go in the rule's `(regressions from real repos)` block, naming the repo. Other tests are named after the module they test (`cli`, `config`, `fixes`, `glob`, `project`, `rule-api`, `suppress`, `formatters`, `hook`, `lsp`, `official`).
- `examples/messy-repo` is deliberately broken and `examples/clean-repo` must score 100.

## Writing a rule

- A rule that looks at one file at a time sets `meta.kinds` (if it applies only to some kinds of file) and implements `checkFile({ file, report, options })`. Reports go to that file unless `file` is given.
- A rule for the config files sets `meta.configKinds` and implements `checkConfig({ config, report })`; `config.data` is the parsed JSON or TOML, and `config.locate([...path])` gives the line of a key. Use `CONFIG_KINDS[config.kind].tool` to name the tool in messages. A rule can have both `checkFile` and `checkConfig`.
- A rule that compares files implements `check({ project, report, options })` instead.
- Use `proseLines` or `bodyLines` from `src/parse.ts` rather than `file.lines`, so code blocks and inline code are handled the same way everywhere.

## Conventions

- Imports use `.ts` extensions; `tsc` rewrites them to `.js` when building.
- Only erasable TypeScript syntax (no enums or parameter properties), so Node can run the sources directly.
- Rule messages say what is wrong and what to do about it, in plain sentences.
- Prefer missing a case over a false positive. Check new rules against a few real repos before adding them.
