// VS Code client for `agentcop lsp`. All checking happens in the language server; this file only
// starts it for the files agentcop lints.
const vscode = require('vscode');
const { LanguageClient } = require('vscode-languageclient/node');

/** The agentcop release this extension was made for: the server runs that version through npx. */
const AGENTCOP_VERSION = '0.2.0';

/** Files agentcop lints. The server ignores anything else, so this only keeps it from waking up for nothing. */
const PATTERNS = [
  '**/{CLAUDE,CLAUDE.local,AGENTS,AGENTS.override,GEMINI}.md',
  '**/SKILL.md',
  '**/.claude/{agents,commands,rules}/**/*.md',
  '**/.cursor/rules/**/*.{md,mdc}',
  '**/{.cursorrules,.windsurfrules,.clinerules}',
  '**/{.windsurf,.devin}/rules/**/*.md',
  '**/{.clinerules,.cline/rules}/*.{md,markdown,txt}',
  '**/.github/copilot-instructions.md',
  '**/.github/instructions/**/*.instructions.md',
  '**/.github/prompts/**/*.prompt.md',
  '**/.github/agents/*.agent.md',
  '**/.github/chatmodes/*.chatmode.md',
  '**/.gemini/commands/**/*.toml',
  '**/.claude/settings{,.local}.json',
  '**/.mcp.json',
  '**/hooks/hooks.json',
  '**/{.cursor,.vscode}/mcp.json',
  '**/.gemini/settings.json',
  '**/.codex/config.toml',
  '**/{agents,commands}/*.md',
];

let client;

function activate(context) {
  const configured = vscode.workspace.getConfiguration('agentcop').get('command') ?? [];
  const [command, ...args] = configured.length ? configured : ['npx', '--yes', `agentcop@${AGENTCOP_VERSION}`, 'lsp'];
  client = new LanguageClient(
    'agentcop',
    'agentcop',
    { command, args, options: { shell: process.platform === 'win32' } },
    { documentSelector: PATTERNS.map((pattern) => ({ scheme: 'file', pattern })) },
  );
  context.subscriptions.push(client);
  return client.start();
}

function deactivate() {
  return client?.stop();
}

module.exports = { activate, deactivate };
