# Changelog

## 0.1.0

First release.

- 24 rules across structure, triggering, token budget, stale references, consistency, style and safety.
- Finds Claude Code, AGENTS.md, Agent Skills, Cursor, Copilot, Gemini CLI and Windsurf instruction files.
- `--fix` for field typos, tool-name case, enum values, skill names, package-manager commands and repeated paragraphs.
- Tuned against 25 popular open-source repos to keep false positives out.
- Pretty, JSON and SARIF output; context health score and README badge.
- GitHub Action and pre-commit hook.
