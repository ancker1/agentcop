// What each tool accepts in agent files: frontmatter fields, tool names, enum values, models.
// These change upstream, so they live here, apart from the rules that use them.
//
// Last verified: 2026-12-09 against
// - Claude Code: code.claude.com/docs (skills, subagents, rules, tools reference)
// - Agent Skills: agentskills.io/specification
// - Cursor: cursor.com/docs (rules)
// - Claude Code settings, hooks and MCP: code.claude.com/docs/en/settings-reference, /permissions, /hooks, /mcp
// - VS Code and GitHub Copilot: prompt files, custom agents (code.visualstudio.com/docs/agent-customization,
//   docs.github.com/en/copilot/reference/custom-agents-configuration)
// - Windsurf / Devin Desktop: docs.devin.ai/desktop/devin-local/customizations; Cline: docs.cline.bot/customization/cline-rules
// - Codex: openai/codex codex-rs/core/config.schema.json; Gemini CLI: google-gemini/gemini-cli schemas/settings.schema.json
// `node scripts/check-upstream.ts` compares the Claude Code, Codex and Gemini CLI lists with their sources.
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
  // VS Code prompt files (code.visualstudio.com/docs/agent-customization/prompt-files).
  'copilot-prompt': ['description', 'name', 'argument-hint', 'agent', 'model', 'tools'],
  // Custom agents, as VS Code and GitHub.com read them (code.visualstudio.com/docs/agents/reference/custom-agent-file-reference,
  // docs.github.com/en/copilot/reference/custom-agents-configuration).
  'copilot-agent': [
    'name', 'description', 'argument-hint', 'advancedOptions', 'tools', 'agents', 'model', 'model-policy', 'reasoning-effort', 'skills',
    'deferred-tool-loading', 'strict-tools-list', 'include-custom-instructions', 'github', 'user-invocable', 'disable-model-invocation',
    'target', 'mcp-servers', 'handoffs', 'hooks', 'metadata',
  ],
  // Windsurf, now Devin Desktop (docs.devin.ai/desktop/devin-local/customizations).
  'windsurf-rule': ['trigger', 'globs', 'description'],
  // Cline (docs.cline.bot/customization/cline-rules); `name`, `disabled` and `enabled` are read by its loader.
  'cline-rule': ['paths', 'name', 'disabled', 'enabled'],
};

/** Fields that still work but were renamed or retired: what to say about each. */
export const DEPRECATED_FIELDS: Partial<Record<FileKind, Record<string, { message: string; rename?: string }>>> = {
  'copilot-prompt': { mode: { message: 'was renamed to `agent`', rename: 'agent' } },
  'copilot-agent': { infer: { message: 'is retired; use `user-invocable` and `disable-model-invocation` instead' } },
};

/** Fields that belong to a different file kind: the usual mix-up between skills and subagents. */
export const ALIASES: Partial<Record<FileKind, Record<string, string>>> = {
  skill: { tools: 'allowed-tools', disallowedTools: 'disallowed-tools', 'when-to-use': 'when_to_use' },
  command: { tools: 'allowed-tools', disallowedTools: 'disallowed-tools', 'when-to-use': 'when_to_use' },
  agent: { 'allowed-tools': 'tools', allowedTools: 'tools', 'disallowed-tools': 'disallowedTools' },
  'cursor-rule': { glob: 'globs', always: 'alwaysApply', alwaysapply: 'alwaysApply' },
  rule: { path: 'paths', globs: 'paths' },
  'copilot-agent': { 'allowed-tools': 'tools', allowedTools: 'tools', mcpServers: 'mcp-servers', 'mcp_servers': 'mcp-servers', argumentHint: 'argument-hint' },
  'copilot-prompt': { 'allowed-tools': 'tools', argumentHint: 'argument-hint' },
  'windsurf-rule': { glob: 'globs', paths: 'globs' },
  'cline-rule': { path: 'paths', globs: 'paths', applyTo: 'paths' },
};

/** Claude Code's built-in tools (code.claude.com/docs/en/tools-reference). */
export const BUILTIN_TOOLS = [
  'Agent', 'Artifact', 'AskUserQuestion', 'Bash', 'CronCreate', 'CronDelete', 'CronList', 'Edit', 'EndConversation', 'EnterPlanMode',
  'EnterWorktree', 'ExitPlanMode', 'ExitWorktree', 'Glob', 'Grep', 'LSP', 'ListAgents', 'ListMcpResourcesTool', 'ListPlugins', 'ListSkills',
  'Monitor', 'NotebookEdit', 'PowerShell', 'PushNotification', 'REPL', 'ReadMcpResourceTool', 'Read', 'RemoteTrigger', 'ReportFindings',
  'ScheduleWakeup', 'SearchPlugins', 'SearchSkills', 'SendFeedback', 'SendMessage', 'SendUserFile', 'ShareOnboardingGuide', 'Skill',
  'SubagentHandback', 'SuggestPluginInstall', 'SuggestSkills', 'TaskCreate', 'TaskGet', 'TaskList', 'TaskStop', 'TaskUpdate', 'TodoWrite',
  'ToolSearch', 'WaitForMcpServers', 'WebFetch', 'WebSearch', 'Workflow', 'Write', 'propose_skills',
];

/** Earlier names that permission rules and the tools fields still accept. */
export const LEGACY_TOOLS = ['Task', 'TaskOutput', 'KillShell', 'KillBash', 'MultiEdit', 'LS', 'NotebookRead', 'BashOutput'];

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
  'copilot-agent': { target: ['vscode', 'github-copilot'], 'model-policy': ['preferred', 'required'] },
  // `agent` is listed by the Devin CLI docs without explanation; accepted so it is not reported.
  'windsurf-rule': { trigger: ['always_on', 'model_decision', 'glob', 'manual', 'agent'] },
};
export const BOOLEANS: Partial<Record<FileKind, string[]>> = {
  skill: ['disable-model-invocation', 'user-invocable', 'background'],
  command: ['disable-model-invocation', 'user-invocable', 'background'],
  agent: ['background'],
  'cursor-rule': ['alwaysApply'],
  'copilot-agent': ['user-invocable', 'disable-model-invocation', 'infer', 'deferred-tool-loading', 'strict-tools-list', 'include-custom-instructions'],
  'cline-rule': ['disabled', 'enabled'],
};

export const MODEL_ALIASES = ['sonnet', 'opus', 'haiku', 'fable', 'inherit', 'default', 'opusplan', 'best'];

/** Hook events Claude Code accepts in settings and plugin hooks (code.claude.com/docs/en/hooks). */
export const HOOK_EVENTS = [
  'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PostToolBatch', 'Notification', 'UserPromptSubmit', 'UserPromptExpansion', 'PreSkillShellCommand',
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

/**
 * Top-level keys of Claude Code's settings.json (code.claude.com/docs/en/settings-reference, "Settings index",
 * every scope but Global config).
 */
export const SETTINGS_KEYS = [
  'advisorModel', 'agent', 'agentPushNotifEnabled', 'allowAllClaudeAiMcps', 'allowClaudeInChromeWithManagedMcp', 'allowedAdminConsoleOrgUUIDs',
  'allowedChannelPlugins', 'allowedHttpHookUrls', 'allowedMcpServers', 'allowedProviders', 'allowManagedHooksOnly', 'allowManagedMcpServersOnly',
  'allowManagedPermissionRulesOnly', 'alwaysThinkingEnabled', 'apiKeyHelper', 'askUserQuestionTimeout', 'appendPlugins', 'attribution',
  'attributionProject', 'attributionProjectPolicy', 'autoCompactEnabled', 'autoCompactWindow', 'autoContinueAtUsageLimit', 'autoMemoryDirectory',
  'autoMemoryEnabled', 'autoMode', 'autoScrollEnabled', 'autoUpdatesChannel', 'availableModels', 'availableModelsMatch', 'awaySummaryEnabled',
  'awsAuthRefresh', 'awsCredentialExport', 'axScreenReader', 'bashEditDiffEnabled', 'bashOutputMaxChars', 'blockedMarketplaces',
  'browserExternalPageTools', 'channelsEnabled', 'claudeMd', 'claudeMdExcludes', 'cleanupPeriodDays', 'companyAnnouncements', 'crossSessionInbound',
  'customHeadersHelper', 'defaultShell', 'deniedMcpServers', 'deniedModels', 'desktopMcpServersListScope', 'desktopSessionCleanupPeriodDays',
  'dialogExpiry', 'disableAgentView', 'disableAllHooks', 'disableArtifact', 'disableAutoMode', 'disableBrowserExternalNavigation',
  'disableBundledSkills', 'disableClaudeAiConnectors', 'disableCommandPluginSources', 'disableDeepLinkRegistration', 'disableDesktopLocalSessions',
  'disableDirectMcpSkills', 'disabledMcpjsonServers', 'disableMobileSimulatorTools', 'disableRemoteControl', 'disableRemotePreviewScripts',
  'disableSideloadFlags', 'disableSkillShellExecution', 'disableWindowsBashCommandSplit', 'disableWorkflows', 'editorMode', 'effortLevel',
  'emojiCompletionEnabled', 'enableAllProjectMcpServers', 'enableArtifact', 'enabledMcpjsonServers', 'enabledPlugins', 'enableWorkflows',
  'enforceAnthropicSignIn', 'enforceAvailableModels', 'env', 'extraKnownMarketplaces', 'fallbackModel', 'fastMode', 'fastModePerSessionOptIn',
  'feedbackDrafts', 'feedbackSurveyRate', 'fileCheckpointingEnabled', 'fileSuggestion', 'footerLinksRegexes', 'forceLoginGatewayUrl',
  'forceLoginMethod', 'forceLoginOrgUUID', 'forceRemoteSettingsRefresh', 'gatewayInternalNetworks', 'gcpAuthRefresh', 'hooks',
  'httpHookAllowedEnvVars', 'idleCompaction', 'includeCoAuthoredBy', 'includeGitInstructions', 'inputNeededNotifEnabled', 'isolatePeerMachines',
  'keybindingFlavor', 'language', 'managedMcpServers', 'managedSourcesBehavior', 'maxEffortLevel', 'maxProseWidth', 'minimumVersion', 'model',
  'modelOverrides', 'modelPicker', 'modelPricing', 'modelSettings', 'otelHeadersHelper', 'outputStyle', 'parentSettingsBehavior', 'permissions',
  'plansDirectory', 'pluginConfigs', 'pluginSuggestionMarketplaces', 'pluginTrustMessage', 'policyHelper', 'preferredNotifChannel',
  'prefersReducedMotion', 'prependPlugins', 'processWrapper', 'promptCacheTtl', 'promptSuggestionEnabled', 'prUrlTemplate', 'remote',
  'remoteControlAtStartup', 'requiredMaximumVersion', 'requiredMinimumVersion', 'respectGitignore', 'respondToBashCommands', 'sandbox',
  'showClearContextOnPlanAccept', 'showThinkingSummaries', 'showTurnDuration', 'skillListingBudgetFraction', 'skillListingMaxDescChars',
  'skillOverrides', 'skipAutoPermissionPrompt', 'skipDangerousModePermissionPrompt', 'skipWebFetchPreflight', 'spellcheck', 'spinnerTipsEnabled',
  'spinnerTipsOverride', 'spinnerVerbs', 'sshConfigs', 'sshHostAllowlist', 'sshHostCommands', 'statusLine', 'strictKnownMarketplaces',
  'strictPluginOnlyCustomization', 'subagentPromptCacheTtl', 'switchModelsOnFlag', 'syncClaudeAiPlugins', 'syncClaudeAiSkills',
  'syntaxHighlightingDisabled', 'taskOutputMaxChars', 'teammateMode', 'terminalProgressBarEnabled', 'terminalTitleFromRename', 'theme',
  'timeFormat', 'timeZone', 'tui', 'ultracode', 'useAutoModeDuringPlan', 'verbose', 'viewMode', 'vimInsertModeRemaps', 'voice', 'voiceEnabled',
  'wheelScrollAccelerationEnabled', 'workflowKeywordTriggerEnabled', 'workflowSizeGuideline', 'worktree', 'wslInheritsWindowsSettings',
];

/** Keys that belong in `~/.claude.json`; Claude Code ignores them in settings.json. */
export const GLOBAL_CONFIG_KEYS = [
  'autoConnectIde', 'autoInstallIdeExtension', 'claudeInChromeDefaultEnabled', 'copyFullResponse', 'copyOnSelect', 'defaultToAgentsView',
  'diffTool', 'externalEditorContext', 'leftArrowOpensAgents', 'permissionExplainerEnabled', 'prStatusFooterEnabled', 'teammateDefaultModel',
];

/** Settings that still parse but were replaced: the replacement, or '' when the setting no longer does anything. */
export const DEPRECATED_SETTINGS: Record<string, string> = {
  includeCoAuthoredBy: '`attribution`',
  voiceEnabled: '`voice.enabled`',
  disableArtifact: '`enableArtifact`',
  ignorePatterns: '`Read(...)` rules in `permissions.deny`',
  keybindingFlavor: '',
  taskOutputMaxChars: '',
};

/** Keys inside `permissions` (`disableAutoMode` is also read at the top level). */
export const PERMISSIONS_KEYS = [
  'additionalDirectories', 'allow', 'ask', 'blockReadsOutsideWorkingDirectories', 'blockWritesOutsideWorkingDirectories', 'defaultMode', 'deny',
  'denyInsteadOfPrompting', 'disableAutoMode', 'disableBypassPermissionsMode',
];

/** Settings whose value is a shell command, and the path to it in settings.json. */
export const COMMAND_SETTINGS: (readonly string[])[] = [
  ['statusLine', 'command'], ['fileSuggestion', 'command'], ['apiKeyHelper'], ['awsAuthRefresh'], ['awsCredentialExport'], ['gcpAuthRefresh'], ['otelHeadersHelper'],
];

// Codex: github.com/openai/codex, codex-rs/core/config.schema.json, config/src/loader/mod.rs and protocol/src/protocol.rs.

/** Top-level keys of Codex's config.toml. Codex warns about any other key and ignores it. */
export const CODEX_KEYS = [
  'agents', 'allow_login_shell', 'allow_symlinked_codex_home', 'analytics', 'approval_policy', 'approvals_reviewer', 'apps', 'apps_mcp_product_sku',
  'audio', 'auto_review', 'background_terminal_max_timeout', 'browser_use', 'chatgpt_base_url', 'check_for_update_on_startup',
  'cli_auth_credentials_store', 'cloud', 'code_mode', 'compact_prompt', 'computer_use', 'daybreak', 'default_permissions', 'desktop',
  'developer_instructions', 'disable_paste_burst', 'experimental_compact_prompt_file', 'experimental_realtime_start_instructions',
  'experimental_realtime_webrtc_call_base_url', 'experimental_realtime_ws_backend_prompt', 'experimental_realtime_ws_base_url',
  'experimental_realtime_ws_model', 'experimental_realtime_ws_startup_context', 'experimental_thread_store', 'experimental_use_unified_exec_tool',
  'features', 'feedback', 'file_opener', 'forced_chatgpt_workspace_id', 'forced_login_method', 'ghost_snapshot', 'goals', 'hide_agent_reasoning',
  'history', 'hooks', 'include_apps_instructions', 'include_collaboration_mode_instructions', 'include_environment_context',
  'include_environment_context_time', 'include_permissions_instructions', 'instructions', 'log_dir', 'marketplaces', 'mcp_enterprise_managed_auth',
  'mcp_oauth_callback_port', 'mcp_oauth_callback_url', 'mcp_oauth_credentials_store', 'mcp_optional_startup_grace_ms', 'mcp_servers', 'memories',
  'model', 'model_auto_compact_token_limit', 'model_auto_compact_token_limit_scope', 'model_catalog_json', 'model_context_window',
  'model_instructions_file', 'model_post_turn_compact_threshold_percent', 'model_provider', 'model_providers', 'model_reasoning_effort',
  'model_reasoning_summary', 'model_verbosity', 'notice', 'notify', 'openai_base_url', 'orchestrator', 'oss_provider', 'otel', 'permissions',
  'personality', 'plan_mode_reasoning_effort', 'plugins', 'profile', 'profiles', 'project_doc_fallback_filenames', 'project_doc_max_bytes',
  'project_root_markers', 'projects', 'realtime', 'responses', 'responses_api_metadata', 'review_model', 'rollout_trace', 'sandbox_mode',
  'sandbox_workspace_write', 'service_tier', 'shell_environment_policy', 'show_raw_agent_reasoning', 'skills', 'sqlite_home',
  'suppress_unstable_features_warning', 'thread_unload_delay_secs', 'tool_output_token_limit', 'tool_suggest', 'tools', 'tui', 'web_search', 'windows',
];

/** Top-level Codex keys that take one of a fixed set of strings. Any other string stops Codex at startup. */
export const CODEX_ENUMS: Record<string, string[]> = {
  approval_policy: ['on-request', 'never'],
  approvals_reviewer: ['user', 'auto_review', 'guardian_subagent'],
  cli_auth_credentials_store: ['file', 'keyring', 'auto', 'ephemeral'],
  file_opener: ['vscode', 'vscode-insiders', 'windsurf', 'cursor', 'none'],
  forced_login_method: ['chatgpt', 'api'],
  mcp_oauth_credentials_store: ['auto', 'file', 'keyring', 'disabled'],
  model_auto_compact_token_limit_scope: ['total', 'body_after_prefix'],
  model_reasoning_summary: ['auto', 'concise', 'detailed', 'none'],
  model_verbosity: ['low', 'medium', 'high'],
  personality: ['none', 'friendly', 'pragmatic'],
  sandbox_mode: ['read-only', 'workspace-write', 'danger-full-access'],
  web_search: ['disabled', 'cached', 'indexed', 'live'],
};

/** Keys Codex strips from a project's `.codex/config.toml`, with a warning; they work only in `~/.codex/config.toml`. */
export const CODEX_PROJECT_DENYLIST = [
  'openai_base_url', 'chatgpt_base_url', 'apps_mcp_product_sku', 'responses_api_metadata', 'model_provider', 'model_providers', 'notify', 'profile',
  'profiles', 'experimental_realtime_webrtc_call_base_url', 'experimental_realtime_ws_base_url', 'otel',
];

// Gemini CLI: github.com/google-gemini/gemini-cli, schemas/settings.schema.json and docs/cli/custom-commands.md.

/** Top-level keys of `.gemini/settings.json`, with the keys of each section (null for a key that is not a section of named settings). */
export const GEMINI_SETTINGS: Record<string, string[] | null> = {
  $schema: null, mcpServers: null, policyPaths: null, adminPolicyPaths: null,
  general: [
    'preferredEditor', 'openEditorInNewWindow', 'vimMode', 'defaultApprovalMode', 'devtools', 'enableAutoUpdate', 'enableAutoUpdateNotification',
    'enableNotifications', 'notificationMethod', 'checkpointing', 'plan', 'retryFetchErrors', 'maxAttempts', 'debugKeystrokeLogging',
    'sessionRetention', 'topicUpdateNarration', 'logRagSnippets',
  ],
  output: ['format'],
  ui: [
    'debugRainbow', 'theme', 'autoThemeSwitching', 'terminalBackgroundPollingInterval', 'customThemes', 'hideWindowTitle', 'inlineThinkingMode',
    'showStatusInTitle', 'dynamicWindowTitle', 'showHomeDirectoryWarning', 'showCompatibilityWarnings', 'hideTips', 'escapePastedAtSymbols',
    'showShortcutsHint', 'compactToolOutput', 'hideBanner', 'hideContextSummary', 'footer', 'hideFooter', 'collapseDrawerDuringApproval',
    'showMemoryUsage', 'showLineNumbers', 'showCitations', 'showModelInfoInChat', 'showUserIdentity', 'useAlternateBuffer', 'renderProcess',
    'terminalBuffer', 'useBackgroundColor', 'incrementalRendering', 'showSpinner', 'loadingPhrases', 'errorVerbosity', 'customWittyPhrases',
    'accessibility',
  ],
  ide: ['enabled', 'hasSeenNudge'],
  privacy: ['usageStatisticsEnabled'],
  telemetry: null,
  billing: ['overageStrategy', 'vertexAi'],
  model: ['name', 'maxSessionTurns', 'requestTimeoutMs', 'summarizeToolOutput', 'compressionThreshold', 'disableLoopDetection', 'skipNextSpeakerCheck'],
  modelConfigs: ['aliases', 'customAliases', 'customOverrides', 'overrides', 'modelDefinitions', 'modelIdResolutions', 'classifierIdResolutions', 'modelChains'],
  agents: ['overrides', 'browser'],
  context: [
    'fileName', 'importFormat', 'includeDirectoryTree', 'discoveryMaxDirs', 'memoryBoundaryMarkers', 'includeDirectories',
    'loadMemoryFromIncludeDirectories', 'fileFiltering',
  ],
  tools: [
    'sandbox', 'sandboxAllowedPaths', 'sandboxNetworkAccess', 'shell', 'core', 'allowed', 'confirmationRequired', 'exclude', 'discoveryCommand',
    'callCommand', 'useRipgrep', 'truncateToolOutputThreshold', 'disableLLMCorrection',
  ],
  mcp: ['serverCommand', 'allowed', 'excluded'],
  useWriteTodos: null,
  security: [
    'toolSandboxing', 'disableYoloMode', 'disableAlwaysAllow', 'enablePermanentToolApproval', 'autoAddToPolicyByDefault', 'blockGitExtensions',
    'allowedExtensions', 'folderTrust', 'environmentVariableRedaction', 'auth', 'enableConseca',
  ],
  advanced: ['autoConfigureMemory', 'dnsResolutionOrder', 'excludedEnvVars', 'ignoreLocalEnv', 'bugCommand'],
  experimental: [
    'gemma', 'voiceMode', 'voice', 'adk', 'enableAgents', 'worktrees', 'extensionManagement', 'extensionConfig', 'extensionRegistry',
    'extensionRegistryURI', 'extensionReloading', 'useOSC52Paste', 'useOSC52Copy', 'taskTracker', 'modelSteering', 'directWebFetch',
    'dynamicModelConfiguration', 'gemmaModelRouter', 'stressTestProfile', 'autoMemory', 'generalistProfile', 'powerUserProfile',
    'contextManagement', 'topicUpdateNarration',
  ],
  extensions: ['disabled', 'workspacesWithMigrationNudge'],
  skills: ['enabled', 'disabled'],
  hooksConfig: ['enabled', 'disabled', 'notifications'],
  hooks: ['BeforeTool', 'AfterTool', 'BeforeAgent', 'AfterAgent', 'Notification', 'SessionStart', 'SessionEnd', 'PreCompress', 'BeforeModel', 'AfterModel', 'BeforeToolSelection'],
  contextManagement: ['historyWindow', 'messageLimits', 'tools'],
  admin: ['secureModeEnabled', 'extensions', 'mcp', 'skills'],
};

/** Keys of a Gemini CLI custom command (`.gemini/commands/**\/*.toml`); `prompt` is required. */
export const GEMINI_COMMAND_KEYS = ['prompt', 'description'];
