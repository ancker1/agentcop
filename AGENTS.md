# agentcop

A linter for AI agent instruction files. TypeScript, no runtime dependencies besides `yaml`.

## Commands

- `npm test` runs the vitest suite. Run it after every change.
- `npm run typecheck` must pass; the project uses strict mode and `noUncheckedIndexedAccess`.
- `npm run docs` regenerates `docs/rules.md` from rule metadata. Run it whenever a rule's text or options change; CI fails if it is out of date.
- `node src/cli.ts examples/messy-repo` runs the CLI from source without building.

## Layout

- `src/rules/` holds one file per category. Register new rules in `src/rules/index.ts`.
- `src/project.ts` finds and classifies agent files; `src/lint.ts` runs rules, applies fixes and handles disable comments.
- `test/rules.test.ts` has a block per rule: one case that triggers it and one realistic case that must not.
- `examples/messy-repo` is deliberately broken and `examples/clean-repo` must score 100.

## Conventions

- Imports use `.ts` extensions; `tsc` rewrites them to `.js` when building.
- Only erasable TypeScript syntax (no enums or parameter properties), so Node can run the sources directly.
- Rule messages say what is wrong and what to do about it, in plain sentences.
- Prefer missing a case over a false positive. Check new rules against a few real repos before adding them.
