import type { MarkdownInfo } from './markdown.ts';

export type Severity = 'error' | 'warn' | 'info';

/**
 * What an agent file is, which decides how it is loaded and which rules apply.
 * - instructions: CLAUDE.md, AGENTS.md, GEMINI.md, copilot-instructions.md, .cursorrules, .windsurfrules, a .clinerules file
 * - skill: SKILL.md (Claude Code / Agent Skills)
 * - agent: subagent definitions (.claude/agents/*.md)
 * - command: slash commands (.claude/commands/*.md)
 * - rule: Claude Code rules (.claude/rules/*.md)
 * - cursor-rule: Cursor project rules (.cursor/rules/*.mdc)
 * - copilot-prompt: VS Code prompt files (.github/prompts/*.prompt.md)
 * - copilot-agent: Copilot custom agents (.github/agents/*.agent.md, and the older .github/chatmodes/*.chatmode.md)
 * - windsurf-rule: Windsurf (Devin Desktop) rules (.windsurf/rules/*.md, .devin/rules/*.md)
 * - cline-rule: Cline rules (.clinerules/*.md, .cline/rules/*.md)
 */
export type FileKind = 'instructions' | 'skill' | 'agent' | 'command' | 'rule' | 'cursor-rule' | 'copilot-prompt' | 'copilot-agent' | 'windsurf-rule' | 'cline-rule';

export type Category = 'structure' | 'triggering' | 'budget' | 'stale' | 'consistency' | 'style' | 'safety' | 'config';

/**
 * Agent configuration, checked alongside the agent files:
 * - settings: .claude/settings.json and .claude/settings.local.json (permissions, hooks, env)
 * - mcp: .mcp.json (MCP servers), in a project or a plugin
 * - plugin-hooks: hooks/hooks.json in a Claude Code plugin
 * - cursor-mcp, vscode-mcp: .cursor/mcp.json and .vscode/mcp.json (MCP servers)
 * - gemini-settings: .gemini/settings.json (Gemini CLI settings, including MCP servers)
 * - codex-config: .codex/config.toml (Codex settings, including MCP servers), in TOML
 * - gemini-command: TOML files under .gemini/commands/ (Gemini CLI custom commands)
 */
export type ConfigKind = 'settings' | 'mcp' | 'plugin-hooks' | 'cursor-mcp' | 'vscode-mcp' | 'gemini-settings' | 'codex-config' | 'gemini-command';

export interface ConfigFile {
  /** Path relative to the project root, with forward slashes. */
  path: string;
  absPath: string;
  kind: ConfigKind;
  text: string;
  lines: string[];
  /** The parsed JSON (or TOML), or undefined when it does not parse. */
  data: unknown;
  /** Where parsing failed. */
  error?: { message: string; line: number; column: number };
  /** Checked in and shared with everyone who clones the repo (false for settings.local.json). */
  shared: boolean;
  /** The folder its relative paths resolve against: the project (the folder holding `.claude/`, `.cursor/` and so on), or the plugin for plugin files. */
  baseDir: string;
  /** Line and column of the key or item at a path into the data, or of the deepest part of it that exists. */
  locate(path: readonly (string | number)[]): { line: number; column: number };
}

export interface Frontmatter {
  /** Parsed mapping, or null when the YAML is invalid or not a mapping. */
  data: Record<string, unknown> | null;
  /** 1-based line of the opening `---`. */
  startLine: number;
  /** 1-based line of the closing `---`, or -1 when it is never closed. */
  endLine: number;
  /** 1-based line of each top-level key. */
  keyLines: Record<string, number>;
  /** recovered: strict YAML failed but a line-by-line reading found fields (then `data` holds them). */
  error?: { message: string; line: number; recovered?: boolean };
}

export interface AgentFile {
  /** Path relative to the project root, with forward slashes. */
  path: string;
  absPath: string;
  kind: FileKind;
  text: string;
  lines: string[];
  /** Character offset of the start of each line. */
  lineOffsets: number[];
  frontmatter: Frontmatter | null;
  /** 1-based line where the markdown body starts (after frontmatter). */
  bodyStartLine: number;
  /** The markdown body without frontmatter. */
  body: string;
  /** True for lines inside code blocks or frontmatter. Index 0 is line 1. */
  isCode: boolean[];
  /** The body parsed as CommonMark: code blocks, inline code and links with their positions. */
  markdown: MarkdownInfo;
  /** Loaded into every session, so it costs tokens on every request. */
  alwaysLoaded: boolean;
}

export interface Project {
  root: string;
  files: AgentFile[];
  configs: ConfigFile[];
  /** True if a path (relative to root, or absolute) exists on disk. */
  exists(path: string): boolean;
  /** Read a file relative to root; undefined if missing. */
  read(path: string): string | undefined;
  /** Scripts of the package.json nearest to `fromDir` (relative to root), within the root. */
  scriptsFor(fromDir: string): Record<string, string> | null;
  /** True if some file or folder in the repo is this path or ends with it (`api/x.ts` matches `src/api/x.ts`). */
  existsAnywhere(tail: string): boolean;
  /** Paths (relative to root) of files and folders with this exact name, outside test fixtures. */
  pathsNamed(name: string): string[];
  /** Every file and folder path in the repo (relative to root), or undefined if the repo is too large to list. */
  allPaths(): string[] | undefined;
  /** True if any package.json in the repo defines this script (the agent may `cd` into that package first). */
  scriptAnywhere(name: string): boolean;
  /** True if any package.json in the repo depends on or provides a binary with this name. */
  binAnywhere(name: string): boolean;
  /** Targets of the Makefiles from `dir` up to the root, nearest first, or null if there are none. */
  makeTargetsFor(dir: string): Set<string> | null;
  /** True if any Makefile in the repo has this target (the agent may `cd` into that folder first). */
  makeTargetAnywhere(name: string): boolean;
  packageManager: PackageManager | null;
  /** The package manager of the nearest folder (from `dir` up to the root) that declares one. */
  packageManagerFor(dir: string): PackageManager | null;
}

export type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun';

export interface Fix {
  /** Character offsets into the file's text. */
  start: number;
  end: number;
  text: string;
}

export interface Finding {
  ruleId: string;
  severity: Severity;
  message: string;
  file: string;
  line: number;
  column: number;
  fix?: Fix;
}

export type ReportInput = Omit<Finding, 'ruleId' | 'severity' | 'column'> & { column?: number; severity?: Severity };

export interface RuleContext {
  project: Project;
  options: Record<string, unknown>;
  /** Ids of every rule agentcop knows in this run, custom rules included. */
  ruleIds: ReadonlySet<string>;
  report(finding: ReportInput): void;
}

/** What `checkFile` gets: the rule context plus the file, which reports default to. */
export interface FileContext extends Omit<RuleContext, 'report'> {
  file: AgentFile;
  report(finding: Omit<ReportInput, 'file'> & { file?: string }): void;
}

/** What `checkConfig` gets: the rule context plus the config file, which reports default to. */
export interface ConfigContext extends Omit<RuleContext, 'report'> {
  config: ConfigFile;
  report(finding: Omit<ReportInput, 'file'> & { file?: string }): void;
}

export interface RuleMeta {
  id: string;
  category: Category;
  severity: Severity;
  /** One line, shown in --list-rules and the docs index. */
  description: string;
  /** Why it matters and how to fix it; markdown, used in docs/rules.md. */
  rationale: string;
  fixable?: boolean;
  /** Default option values; users override them in config. */
  defaults?: Record<string, unknown>;
  /** Example that triggers the rule, for the docs. */
  example?: string;
  /** The kinds of file `checkFile` runs on. Omitted means every file. */
  kinds?: FileKind[];
  /** The kinds of config file `checkConfig` runs on. Omitted means every config file. */
  configKinds?: ConfigKind[];
}

/**
 * A rule checks one file at a time with `checkFile` (agent files) and `checkConfig` (config
 * files), or the whole project at once with `check` (rules that compare files, such as
 * contradictions between them).
 */
export type Rule =
  | { meta: RuleMeta; checkFile?(ctx: FileContext): void; checkConfig?(ctx: ConfigContext): void; check?: undefined }
  | { meta: RuleMeta; check(ctx: RuleContext): void; checkFile?: undefined; checkConfig?: undefined };

export type RuleSetting = 'off' | Severity | [Severity | 'off', Record<string, unknown>?];

export interface Config {
  rules?: Record<string, RuleSetting>;
  /** Glob patterns (relative to root) of files and folders to skip. */
  ignore?: string[];
}

export interface LintResult {
  root: string;
  files: AgentFile[];
  configs: ConfigFile[];
  findings: Finding[];
  score: number;
  alwaysLoadedTokens: number;
  fixed: number;
}
