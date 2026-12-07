---
name: release-notes
description: Draft release notes from merged pull requests since the last tag. Use when the user asks for a changelog, release notes, or what changed since the last version.
---

1. Find the last tag with `git describe --tags --abbrev=0`.
2. List merged pull requests since then and group them by label.
3. Write one line per change in the past tense, user-facing changes first.
