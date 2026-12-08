# agentcop for VS Code

Shows agentcop's findings in the editor as you type, with its fixes as quick fixes, for `CLAUDE.md`, `AGENTS.md`, skills, subagents, Cursor and Copilot rules, and Claude Code settings, plugin hooks and `.mcp.json`.

The extension is a thin client: it starts `agentcop lsp`, the language server in the agentcop package, so every rule and its config behave as on the command line. Other editors can use the same server; see [Other editors](#other-editors).

**Status:** not published to the Marketplace yet. To try it:

```sh
cd editors/vscode
npm install
code --extensionDevelopmentPath="$PWD"
```

By default it runs `npx --yes agentcop@<version> lsp`. To use a local checkout, set `agentcop.command` to `["node", "/path/to/agentcop/src/cli.ts", "lsp"]`.

## Other editors

Any LSP client can start `npx --yes agentcop lsp` over stdio for Markdown and JSON files. For Neovim:

```lua
vim.lsp.config('agentcop', {
  cmd = { 'npx', '--yes', 'agentcop', 'lsp' },
  filetypes = { 'markdown', 'json' },
  root_markers = { '.git' },
})
vim.lsp.enable('agentcop')
```
