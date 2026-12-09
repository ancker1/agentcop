# Contributing

Thanks for helping. The most useful contributions, in order:

1. **False positives.** Paste the snippet that was flagged and what you expected. A linter people turn off helps nobody.
2. **New checks** for mistakes you have seen agents trip over in real repos.
3. Support for another agent's instruction files.

## Setup

Needs Node 22.18 or newer (the sources run directly with Node's type stripping).

```sh
npm install
npm test            # vitest
npm run typecheck
node src/cli.ts examples/messy-repo   # try it without building
```

## Adding a rule

1. Add the rule to the file in `src/rules/` for its category, or a new file. A rule is an object with `meta` and `check`:

   ```ts
   export const myRule: Rule = {
     meta: {
       id: 'my-rule',
       category: 'style',
       severity: 'warn',
       description: 'One line for --list-rules and the docs table.',
       rationale: 'Why it matters to an agent, and how to fix it. This becomes the docs.',
       example: 'Markdown that triggers the rule.',
       defaults: { max: 5 },          // options users can override
     },
     check({ project, report, options }) {
       for (const f of project.files) {
         // f.kind, f.frontmatter, f.lines, proseLines(f), bodyLines(f) ...
         report({ file: f.path, line: 1, message: 'What is wrong and what to do.' });
       }
     },
   };
   ```

2. Register it in `src/rules/index.ts`.
3. Add tests in `test/rules/<topic>.test.ts`: at least one case that triggers it and one realistic case that must not.
4. Run `npm run docs` to regenerate `docs/rules.md`.
5. Run `node scripts/corpus.ts` to see every finding the change adds or removes on the corpus of real repos (see below).

Guidelines for rules:

- **Precision over recall.** A check that misses some cases is fine; a check that cries wolf gets disabled. Run your rule against a few real repos before opening the PR.
- **Messages say what to do.** "Path `src/x.ts` does not exist. If it moved, update it" beats "Invalid path".
- **Explain the agent's point of view** in `rationale`: what the model will do wrong because of this.
- **Fixes must be safe.** Only offer `fix` when the replacement is certainly what the author meant.
- Use `proseLines(f)` to skip code blocks, and `stripInlineCode()` when inline code should not count.
- Skills, subagents and commands outside `.claude/` are portable; use `isRepoSpecific(f)` before checking them against this repo's files or scripts.

## Checking against real repos

`node scripts/corpus.ts` clones the repos in `scripts/corpus/repos.json`, each pinned to a commit, into `~/.cache/agentcop-corpus` (or `--dir`, or `$AGENTCOP_CORPUS_DIR`), lints them, and compares the findings with `scripts/corpus/baseline.tsv`. It prints every finding that is new or gone and exits 1 if there are any. Read each one: a new finding is a bug found or a false positive, a finding that went away is a fix or a lost true positive. When the difference is right, run it again with `--update` and commit the baseline with the change. `--only owner/repo` lints a few repos; `--bump` moves every pin to the repo's current default branch.

## Keeping vendor data current

`src/data/vendors.ts` lists what each tool accepts. `node scripts/check-upstream.ts` compares those lists with the Claude Code docs and the Codex and Gemini CLI schemas and source, and reports what changed upstream. The `upstream` workflow runs it; start it from the Actions tab. After updating the lists, update the "Last verified" line.

## Releasing

Update `CHANGELOG.md` and the version in `package.json`, then `npm publish` (runs typecheck, tests and build first). Tag the release `vX.Y.Z` and move the `v0` tag for the GitHub Action.
