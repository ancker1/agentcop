// PostToolUse hook for the agentcop plugin.
//
// Claude Code runs this after every Write and Edit. Most edits are to source files agentcop never
// lints, so check the path here (one quick `node` start) and only then start agentcop through npx,
// which is much slower. agentcop then decides exactly whether the file is an agent file.
//
// AGENTCOP_HOOK_COMMAND overrides the command (tests, local development).
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// A superset of the files agentcop lints.
const CANDIDATE = /(?:\.mdc?|(?:^|[\\/])\.(?:cursorrules|windsurfrules|mcp\.json)|(?:^|[\\/])(?:settings(?:\.local)?|hooks|plugin|marketplace|mcp)\.json|(?:^|[\\/])\.codex[\\/]config\.toml)$/i;

let input = '';
try {
  input = readFileSync(0, 'utf8');
  const { tool_input: t } = JSON.parse(input);
  const file = t?.file_path ?? t?.notebook_path;
  if (typeof file !== 'string' || !CANDIDATE.test(file)) process.exit(0);
} catch {
  process.exit(0);
}

const here = dirname(fileURLToPath(import.meta.url));
let command = process.env.AGENTCOP_HOOK_COMMAND;
if (!command) {
  const { version } = JSON.parse(readFileSync(join(here, '..', '.claude-plugin', 'plugin.json'), 'utf8'));
  command = `npx --yes agentcop@${version} hook`;
}

const r = spawnSync(command, { input, encoding: 'utf8', shell: true, timeout: 55_000 });
// Exit 2 hands the problems to Claude. Anything else (agentcop missing, npm offline, a crash)
// must not get in the way of the edit, so it exits 0 without output.
if (r.status === 2) {
  process.stderr.write(r.stderr);
  process.exit(2);
}
process.exit(0);
