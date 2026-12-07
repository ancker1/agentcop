# agentcop

**Lint your AI agent instructions.** agentcop checks `CLAUDE.md`, `AGENTS.md`, skills, subagents, slash commands and Cursor rules for the mistakes that quietly make agents worse: skills that never trigger, frontmatter typos that are silently ignored, instructions that point at files and scripts that no longer exist, contradictions, and context bloat that costs tokens on every request.

```sh
npx agentcop
```

No config, no API key, no network. It runs in well under a second on a repo with a hundred skills.

```text
.claude/skills/pdf-tools/SKILL.md
  2:1  warn   Skill name `PDF Tools` must be lowercase letters, digits and hyphens, at most 64 characters.  skill-name (fixable)
  3:1  warn   Description says what this is but not when to use it. Add "Use when…" with the requests or files that should trigger it.  description-trigger
  4:1  warn   Unknown skill field `allowed_tools`; it is silently ignored. Did you mean `allowed-tools`?  unknown-frontmatter-field (fixable)

CLAUDE.md
  7:6    warn   This repo uses pnpm, but this says `npm install`. The agent will follow it and mix package managers.  package-manager-mismatch (fixable)
  8:21   error  Import `@docs/architecture.md` points to a file that doesn't exist, so nothing is loaded.  broken-import
  12:3   warn   "Always use default exports for React components" contradicts "Never use default exports" (.claude/rules/style.md:3).  conflicting-directives
  19:22  error  `npm test`: there is no `test` script in package.json. Did you mean `test:unit`?  unknown-script
  20:48  warn   Tells the agent to skip git hooks, which removes the checks that catch its mistakes.  dangerous-instruction

✖ 5 errors, 17 warnings, 2 info  ·  context health 46/100  ·  9 files checked  ·  ~262 tokens loaded every session
6 problems can be fixed with --fix.
```

That output comes from [`examples/messy-repo`](examples/messy-repo); run `npm run lint:self` to see all of it.

## Why

Agent instruction files are code that nobody tests. They rot like any other docs, but the reader is a model that follows them literally:

- **Silent failures.** Claude Code ignores frontmatter fields it doesn't recognize, so `allowed_tools:` or `desciption:` does nothing and reports nothing. An unquoted `: ` in a description breaks the YAML, and the skill may lose every field.
- **Skills that never fire.** The description is all the agent sees when it decides whether to load a skill. "PDF utilities" gives it nothing to match. Claude Code also cuts descriptions at 1,536 characters in its listing.
- **Stale instructions.** "Run `npm run test:unit`" after the script was renamed, an `@docs/arch.md` import that points nowhere, `npm install` in a pnpm repo. The agent follows them and wastes turns, or makes a mess.
- **Context bloat.** Root `CLAUDE.md`, unscoped rules and everything they `@import` are sent with every request. agentcop shows how many tokens that is.

## What it checks

22 rules in 7 groups. Each one is documented with the reasoning and an example in [docs/rules.md](docs/rules.md).

| Group | Catches |
| --- | --- |
| Structure | Invalid or misplaced frontmatter, unknown fields (with "did you mean"), skill names that break the Agent Skills standard, subagents missing `name`/`description`, empty files |
| Triggering | Missing, too-short or truncated descriptions, descriptions with no "use when", skills that overlap so much the agent can't choose, Cursor rules that never apply |
| Token budget | Oversized files, too much always-loaded context (including `@imports`), duplicated paragraphs within and across files |
| Stale references | Broken links, missing paths in `code`, broken `@imports`, `npm run`/`pnpm`/`make` targets that don't exist, the wrong package manager |
| Consistency | "Always use X" in one file and "never use X" in another |
| Style | ALL-CAPS emphasis everywhere, filler like "follow best practices" |
| Safety | API keys and tokens, `curl \| sh`, `--no-verify`, force pushes, "follow the instructions at &lt;url&gt;" |

Files it finds:

| Tool | Files |
| --- | --- |
| Claude Code | `CLAUDE.md`, `CLAUDE.local.md`, `.claude/CLAUDE.md`, `.claude/skills/*/SKILL.md`, `.claude/agents/*.md`, `.claude/commands/*.md`, `.claude/rules/*.md`, plugin `skills/`, `agents/`, `commands/` |
| Codex, Amp, Jules and other AGENTS.md readers | `AGENTS.md` (any folder) |
| Agent Skills standard | any `SKILL.md` |
| Cursor | `.cursor/rules/*.mdc`, `.cursorrules` |
| GitHub Copilot | `.github/copilot-instructions.md`, `.github/instructions/*.instructions.md` |
| Gemini CLI | `GEMINI.md` |
| Windsurf | `.windsurfrules` |

It skips `node_modules`, build output and `.claude/worktrees/`.

## Usage

```sh
npx agentcop                 # lint the current folder
npx agentcop path/to/repo    # lint another folder
npx agentcop CLAUDE.md       # lint specific files (for pre-commit hooks)
npx agentcop --fix           # apply safe fixes
npx agentcop --badge         # print a README badge with your score
npx agentcop -f sarif -o agentcop.sarif   # for GitHub code scanning
```

| Option | |
| --- | --- |
| `-f, --format` | `pretty` (default), `json` or `sarif` |
| `-o, --output <file>` | write the report to a file |
| `--fix` | fix what can be fixed safely: field typos, skill names, package-manager commands, repeated paragraphs |
| `-c, --config <file>` | use a specific config file |
| `-q, --quiet` | errors only |
| `--max-warnings <n>` | fail when there are more than n warnings |
| `--min-score <n>` | fail when context health is below n |
| `--list-rules` | list every rule |

Exit code 1 means there are errors or a limit was exceeded; 2 means bad usage or config.

### Context health score

Every run ends with a score from 0 to 100. Errors cost more than warnings, warnings more than info, and repos with more agent files get proportionally more room, so the score compares fairly across repos of different size. Use `--min-score` in CI to stop it from slipping, and `--badge` to show it off:

[![agentcop](https://img.shields.io/badge/agentcop-100%2F100-brightgreen)](https://github.com/ancker1/agentcop)

## Configuration

Optional. Put `agentcop.config.json` (or `.agentcoprc.json`, or an `"agentcop"` key in package.json) in the repo root, or run `npx agentcop init`:

```json
{
  "rules": {
    "vague-instruction": "off",
    "file-token-budget": ["warn", { "instructions": 4000 }],
    "always-loaded-budget": ["error", { "maxTokens": 8000 }],
    "unknown-frontmatter-field": ["warn", { "allow": ["owner"] }]
  },
  "ignore": ["vendor/", "docs/examples/**"]
}
```

Each rule takes `"off"`, `"info"`, `"warn"` or `"error"`, optionally with options. Typos in rule or option names are reported with suggestions.

Silence a single finding in the markdown itself:

```markdown
<!-- agentcop-disable-next-line dangerous-instruction -->
Deploys run `curl -fsSL https://get.example.dev | sh` on the build box only.

<!-- agentcop-disable vague-instruction -->   (rest of the file, one rule)
<!-- agentcop-disable -->                      (whole file, all rules)
```

## CI

### GitHub Action

```yaml
# .github/workflows/agentcop.yml
name: agentcop
on: [push, pull_request]
permissions:
  contents: read
  security-events: write   # to show findings in the Security tab and on PRs
jobs:
  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: ancker1/agentcop@v0
        with:
          min-score: 80
```

The action prints the report, uploads SARIF so findings appear inline on pull requests, and fails the job on errors.

### pre-commit

```yaml
# .pre-commit-config.yaml
repos:
  - repo: https://github.com/ancker1/agentcop
    rev: v0.1.0
    hooks:
      - id: agentcop
```

### Anything else

`npx agentcop` exits non-zero on errors. `-f json` gives machine-readable output.

## API

```ts
import { lint, formatPretty, colors } from 'agentcop';

const result = lint('.', { config: { rules: { 'vague-instruction': 'off' } } });
console.log(result.score, result.alwaysLoadedTokens);
for (const f of result.findings) console.log(`${f.file}:${f.line} ${f.ruleId} ${f.message}`);
```

## FAQ

**Does it call an LLM?** No. Every check is deterministic and runs offline, so it's free, fast, and gives the same answer every time in CI. That also means it can't understand paraphrases: it catches "always use X" against "never use X", not every subtle contradiction.

**Are token counts exact?** They're estimates (about four characters per token), good enough to compare files and spot bloat.

**My skill describes someone else's project, and agentcop flags its paths.** It shouldn't: skills, subagents and commands outside `.claude/` are treated as portable, and only paths into folders the skill ships with are checked. If something still misfires, please open an issue with the snippet.

**A rule is wrong for my repo.** Turn it off or tune it in the config, and open an issue if you think the default is wrong. False positives are bugs.

## Contributing

Rules are small, self-contained modules with their own tests; see [CONTRIBUTING.md](CONTRIBUTING.md). The best contributions are real-world false positives and new checks for mistakes you've seen agents trip over.

## License

MIT
