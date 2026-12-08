// What each tool accepts in agent files: frontmatter fields, tool names, enum values, models.
// These change upstream, so they live here, apart from the rules that use them.
//
// Last verified: 2026-12-08 against
// - Claude Code: code.claude.com/docs (skills, subagents, rules, tools reference)
// - Agent Skills: agentskills.io/specification
// - Cursor: cursor.com/docs (rules)
// - Claude Code settings, hooks and MCP: code.claude.com/docs/en/settings, /hooks, /mcp
import type { FileKind } from '../types.ts';

export const SKILL_FIELDS = [
  'name', 'description', 'when_to_use', 'argument-hint', 'arguments', 'disable-model-invocation', 'user-invocable',
  'allowed-tools', 'disallowed-tools', 'model', 'effort', 'context', 'agent', 'background', 'hooks', 'paths', 'shell',
  'metadata', 'license', 'compatibility',
];

/** Frontmatter fields each file kind accepts (Claude Code docs, Agent Skills standard, Cursor rules). */
export const KNOWN_FIELDS: Partial<Record<FileKind, string[]>> = {
  skill: SKILL_FIELDS,
  command: SKILL_FIELDS.filter((f) => f !== 'name' && f !== 'paths'),
  agent: [
    'name', 'description', 'tools', 'disallowedTools', 'model', 'permissionMode', 'maxTurns', 'autoCompactWindow', 'skills',
    'mcpServers', 'hooks', 'memory', 'background', 'effort', 'isolation', 'color', 'initialPrompt', 'omitClaudeMd', 'experimental',
  ],
  rule: ['paths'],
  'cursor-rule': ['description', 'globs', 'alwaysApply'],
};

/** Fields that belong to a different file kind: the usual mix-up between skills and subagents. */
export const ALIASES: Partial<Record<FileKind, Record<string, string>>> = {
  skill: { tools: 'allowed-tools', disallowedTools: 'disallowed-tools', 'when-to-use': 'when_to_use' },
  command: { tools: 'allowed-tools', disallowedTools: 'disallowed-tools', 'when-to-use': 'when_to_use' },
  agent: { 'allowed-tools': 'tools', allowedTools: 'tools', 'disallowed-tools': 'disallowedTools' },
  'cursor-rule': { glob: 'globs', always: 'alwaysApply', alwaysapply: 'alwaysApply' },
  rule: { path: 'paths', globs: 'paths' },
};

/** Claude Code's built-in tools (code.claude.com/docs/en/tools-reference). */
export const BUILTIN_TOOLS = [
  'Agent', 'Artifact', 'AskUserQuestion', 'Bash', 'CronCreate', 'CronDelete', 'CronList', 'Edit', 'EndConversation', 'EnterPlanMode',
  'EnterWorktree', 'ExitPlanMode', 'ExitWorktree', 'Glob', 'Grep', 'LSP', 'ListAgents', 'ListMcpResourcesTool', 'ListPlugins', 'ListSkills',
  'Monitor', 'NotebookEdit', 'PowerShell', 'PushNotification', 'REPL', 'ReadMcpResourceTool', 'Read', 'RemoteTrigger', 'ScheduleWakeup',
  'SearchPlugins', 'SearchSkills', 'SendMessage', 'SendUserFile', 'Skill', 'SuggestPluginInstall', 'SuggestSkills', 'TaskCreate', 'TaskGet',
  'TaskList', 'TaskOutput', 'TaskStop', 'TaskUpdate', 'TodoWrite', 'ToolSearch', 'WaitForMcpServers', 'WebFetch', 'WebSearch', 'Workflow', 'Write',
];

/** Earlier names that permission rules and the tools fields still accept. */
export const LEGACY_TOOLS = ['Task', 'KillShell', 'KillBash', 'MultiEdit', 'LS', 'NotebookRead', 'BashOutput'];

export const KNOWN_TOOLS = new Set([...BUILTIN_TOOLS, ...LEGACY_TOOLS]);
export const TOOL_FIELDS: Partial<Record<FileKind, string[]>> = {
  skill: ['allowed-tools', 'disallowed-tools'],
  command: ['allowed-tools', 'disallowed-tools'],
  agent: ['tools', 'disallowedTools'],
};

export const EFFORT = ['low', 'medium', 'high', 'xhigh', 'max'];
export const ENUMS: Partial<Record<FileKind, Record<string, string[]>>> = {
  skill: { effort: EFFORT, context: ['fork'], shell: ['bash', 'powershell'] },
  command: { effort: EFFORT, context: ['fork'], shell: ['bash', 'powershell'] },
  agent: {
    effort: EFFORT,
    permissionMode: ['default', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions', 'plan', 'manual'],
    memory: ['user', 'project', 'local'],
    isolation: ['worktree'],
    color: ['red', 'blue', 'green', 'yellow', 'purple', 'orange', 'pink', 'cyan'],
  },
};
export const BOOLEANS: Partial<Record<FileKind, string[]>> = {
  skill: ['disable-model-invocation', 'user-invocable', 'background'],
  command: ['disable-model-invocation', 'user-invocable', 'background'],
  agent: ['background'],
  'cursor-rule': ['alwaysApply'],
};

export const MODEL_ALIASES = ['sonnet', 'opus', 'haiku', 'fable', 'inherit', 'default', 'opusplan', 'best'];

/** Hook events Claude Code accepts in settings and plugin hooks (code.claude.com/docs/en/hooks). */
export const HOOK_EVENTS = [
  'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PostToolBatch', 'Notification', 'UserPromptSubmit', 'UserPromptExpansion',
  'SessionStart', 'SessionEnd', 'Stop', 'StopFailure', 'SubagentStart', 'SubagentStop', 'PreCompact', 'PostCompact',
  'PreModelSwitch', 'PostModelSwitch', 'PermissionRequest', 'PermissionDenied', 'Setup', 'TeammateIdle', 'TaskCreated',
  'TaskCompleted', 'Elicitation', 'ElicitationResult', 'ConfigChange', 'DirectoryAdded', 'WorktreeCreate', 'WorktreeRemove',
  'InstructionsLoaded', 'CwdChanged', 'FileChanged', 'MessageDisplay',
];

/** Events whose matcher is compared with the tool name. */
export const TOOL_EVENTS = new Set(['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'PermissionDenied']);

/** Handler types a hook can have. */
export const HOOK_TYPES = ['command', 'prompt', 'agent', 'http', 'mcp_tool'];

/** Values of `permissions.defaultMode` in settings. */
export const PERMISSION_MODES = ['default', 'acceptEdits', 'plan', 'auto', 'dontAsk', 'bypassPermissions', 'manual'];

/** MCP server transports in `.mcp.json`. */
export const MCP_TYPES = ['stdio', 'http', 'sse', 'ws'];
