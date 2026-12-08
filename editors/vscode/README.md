# agentcop for VS Code

Shows [agentcop](https://github.com/ancker1/agentcop)'s findings in the editor as you type, with its fixes as quick fixes (Ctrl+. / Cmd+.), for:

- `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `.github/copilot-instructions.md`, `.cursorrules`
- skills (`SKILL.md`), subagents, slash commands and rules in `.claude/`
- Cursor rules in `.cursor/rules/`
- Claude Code settings, plugin hooks and `.mcp.json`

It catches broken links and paths, scripts that don't exist, frontmatter that won't parse, misspelled fields and tool names, descriptions that won't trigger, rules whose patterns match no files, hooks and permission rules that never run, secrets, and more. Every rule is documented in [docs/rules.md](https://github.com/ancker1/agentcop/blob/main/docs/rules.md).

## Requirements

Node.js 22.18 or later on your `PATH`. The extension starts the agentcop language server with `npx`, so there is nothing else to install.

## Settings

- `agentcop.command`: the command that starts the language server, such as `["node", "/path/to/agentcop/dist/cli.js", "lsp"]`. Empty (the default) runs `npx --yes agentcop@<version> lsp`.

agentcop reads `agentcop.config.json` (or an `"agentcop"` block in `package.json`) from your project, as on the command line, to change severities or turn rules off. In Markdown files, `<!-- agentcop-disable-next-line rule-id -->` silences one line.

## Other editors

The extension is a thin client for `agentcop lsp`, a language server that any LSP client can start over stdio. For Neovim:

```lua
vim.lsp.config('agentcop', {
  cmd = { 'npx', '--yes', 'agentcop', 'lsp' },
  filetypes = { 'markdown', 'json', 'jsonc', 'toml' },
  root_markers = { '.git' },
})
vim.lsp.enable('agentcop')
```

## Install

From the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=ancker1.agentcop), from [Open VSX](https://open-vsx.org/extension/ancker1/agentcop) (Cursor, Windsurf, VSCodium), or with `code --install-extension ancker1.agentcop`.

## Developing

```sh
cd editors/vscode
npm install
code --extensionDevelopmentPath="$PWD"
```

Set `agentcop.command` to `["node", "/path/to/agentcop/src/cli.ts", "lsp"]` to run the server from a checkout.
