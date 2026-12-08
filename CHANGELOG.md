# Changelog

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
