---
name: agentcop
description: Lint this repo's agent instruction files (CLAUDE.md, AGENTS.md, skills, subagents, Claude, Cursor and Copilot rules) with agentcop and fix what it finds. Use when asked to check, lint, audit or clean up agent instructions, or when they seem stale.
allowed-tools: Bash(npx --yes agentcop@0.2.0:*), Read, Edit
---

Run agentcop from the repository root:

```sh
npx --yes agentcop@0.2.0
```

Then work through the findings, errors first:

1. For a finding marked fixable (broken links whose target moved, misspelled frontmatter fields, the wrong package manager), run `npx --yes agentcop@0.2.0 --fix` and review the diff.
2. For the rest, read the message and the lines around it before changing anything. A path that "does not exist" may have moved: search for the file before deleting the reference. When the message suggests a path, check that it is the same file.
3. When a finding is intended (an example of a bad pattern, a file that is generated later), leave the line and add `<!-- agentcop-disable-next-line rule-id -->` above it, rather than rewording correct instructions to satisfy the linter.

Run agentcop again and report what you changed and what is left, with the reason for anything you left.

To learn why a rule exists, run `npx --yes agentcop@0.2.0 --list-rules` or read https://github.com/ancker1/agentcop/blob/main/docs/rules.md.
