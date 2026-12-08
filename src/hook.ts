import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { findConfig } from './config.ts';
import { classifyConfig } from './configfile.ts';
import { lint } from './lint.ts';
import { classify } from './project.ts';
import type { Finding } from './types.ts';

/**
 * Claude Code PostToolUse hook: after Claude writes or edits an agent file (CLAUDE.md, a skill,
 * a rule...), lint that file and hand the problems back to Claude.
 *
 * Exit 2 with the problems on stderr makes Claude Code show them to Claude, which can then fix them.
 * Anything else (not an agent file, no problems, bad input, a crash) exits 0 without output: a
 * hook must never get in the way of the edit itself.
 */
export function runHook(input: string): { code: number; stderr: string } {
  const quiet = { code: 0, stderr: '' };
  let payload: { cwd?: unknown; tool_input?: { file_path?: unknown; notebook_path?: unknown } };
  try {
    payload = JSON.parse(input);
  } catch {
    return quiet;
  }
  const raw = payload.tool_input?.file_path ?? payload.tool_input?.notebook_path;
  if (typeof raw !== 'string' || raw === '') return quiet;
  const cwd = typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : process.cwd();
  const file = isAbsolute(raw) ? raw : resolve(cwd, raw);
  if (!existsSync(file)) return quiet;

  // Lint from the project the file is in: the session folder, or the nearest git root above the file
  // when Claude edits a file outside it (a user-level ~/.claude/skills/x/SKILL.md).
  const inside = (root: string) => {
    const rel = relative(root, file);
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
  };
  const root = inside(cwd) ? cwd : (gitRoot(file) ?? dirname(file));
  const rel = relative(root, file).split(sep).join('/');
  const isConfig = !!classifyConfig(rel, root);
  if (!isConfig && !classify(rel, root)) return quiet;

  const config = findConfig(root)?.config ?? {};
  const result = lint(root, { config, files: [file] });
  // Info findings are suggestions; while Claude is mid-task, only pass on what needs fixing.
  const findings = result.findings.filter((f) => f.severity !== 'info' && f.file === rel);
  if (findings.length === 0) return quiet;
  return { code: 2, stderr: format(rel, findings, isConfig) };
}

function format(rel: string, findings: Finding[], isConfig: boolean): string {
  const lines = findings
    .sort((a, b) => a.line - b.line || a.column - b.column)
    .map((f) => `- line ${f.line}: ${f.message} [${f.ruleId}]`);
  const noun = findings.length === 1 ? 'problem' : 'problems';
  return (
    `agentcop found ${findings.length} ${noun} in ${rel}:\n${lines.join('\n')}\n` +
    (isConfig
      ? 'Fix them, or turn the rule off in agentcop.config.json if it is intended.\n'
      : 'Fix them, or leave a line alone with <!-- agentcop-disable-next-line rule-id --> if it is intended.\n')
  );
}

function gitRoot(file: string): string | undefined {
  let dir = dirname(file);
  for (;;) {
    if (existsSync(join(dir, '.git'))) return dir;
    const up = dirname(dir);
    if (up === dir) return undefined;
    dir = up;
  }
}
