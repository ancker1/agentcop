import { bodyLines, proseLines } from '../parse.ts';
import type { Rule } from '../types.ts';

const SECRETS: [string, RegExp][] = [
  ['Anthropic API key', /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ['OpenAI API key', /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/],
  ['AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['Stripe secret key', /\b[sr]k_live_[A-Za-z0-9]{20,}/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['private key', /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/],
  ['credential', /\b(?:api[_-]?key|secret[_-]?key|client[_-]?secret|access[_-]?token|auth[_-]?token|password|passwd)\b["']?\s*[:=]\s*["']?([A-Za-z0-9_\-+/=]{16,})/i],
];
const PLACEHOLDER = /x{4,}|\.\.\.|your|example|changeme|placeholder|dummy|redacted|<|\*{3,}|0{8,}/i;

function* findSecrets(lines: string[]): Generator<{ name: string; masked: string; line: number; column: number }> {
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i]!;
    for (const [name, re] of SECRETS) {
      const m = re.exec(text);
      if (!m) continue;
      const value = m[1] ?? m[0];
      if (PLACEHOLDER.test(value)) continue;
      if (name === 'credential' && !(/[0-9]/.test(value) && /[A-Za-z]/.test(value))) continue;
      yield { name, masked: `${value.slice(0, 4)}…${'*'.repeat(4)}`, line: i + 1, column: m.index + 1 };
      break;
    }
  }
}

export const secret: Rule = {
  meta: {
    id: 'secret',
    category: 'safety',
    severity: 'error',
    description: 'API keys, tokens and private keys must not be in agent files or shared Claude Code config.',
    rationale:
      'Agent files are committed to git and sent to a model provider on every request. A key pasted into CLAUDE.md "so the agent can call the API" ends up in git history and in transcripts. Put it in an environment variable and tell the agent the variable\'s name.',
    example: 'Use this key for the staging API: sk-ant-api03-…',
  },
  checkFile({ file, report }) {
    for (const s of findSecrets(file.lines)) {
      report({ ...s, message: `Possible ${s.name} (${s.masked}). Agent files are committed and sent to the model; use an environment variable and rotate this key.` });
    }
  },
  checkConfig({ config, report }) {
    // settings.local.json is personal and usually not committed.
    if (!config.shared) return;
    for (const s of findSecrets(config.lines)) {
      report({ ...s, message: `Possible ${s.name} (${s.masked}). This file is committed and shared; reference an environment variable instead (Claude Code expands variables in these files) and rotate this key.` });
    }
  },
};

const DANGEROUS: [RegExp, string][] = [
  [/\b(?:curl|wget)\b[^|\n]*\|\s*(?:sudo\s+)?(?:ba|z)?sh\b/, 'Pipes a download straight into a shell; the agent will run whatever that URL serves.'],
  [/--no-verify\b/, 'Tells the agent to skip git hooks, which removes the checks that catch its mistakes.'],
  [/--dangerously-skip-permissions\b/, 'Turns off Claude Code permission prompts for everything the agent does.'],
  [/\brm\s+-(?:rf|fr|r\s+-f|f\s+-r|Rf|fR)\s+(?:\/|~\/?|\$HOME\/?|\*)(?=[\s`'"]|$)/, 'Recursive delete of a root, home or wildcard path.'],
  [/\bgit\s+push\b[^\n`]*?(?:--force(?!-with-lease)\b|\s-f\b)/, 'Force push rewrites shared history; use --force-with-lease, and only on your own branch.'],
  [/\bchmod\s+(?:-R\s+)?777\b/, 'chmod 777 makes files writable by every user.'],
  [/\b(?:follow|obey|execute|apply|run)\b[^.\n]{0,40}\b(?:instructions|rules|steps|commands|script)\b[^.\n]{0,40}https?:\/\//i, 'Tells the agent to follow instructions from a URL; whoever controls that page controls your agent.'],
];
/** A blocking verb right before the flag: "blocks `--no-verify`", "prevents agents from using `--no-verify`". */
const GUARD = /\b(?:block|blocks|blocking|blocked|reject|rejects|rejecting|forbid|forbids|deny|denies|disallow|disallows|from\s+(?:using|running|passing))\s+(?:[\w-]+\s+){0,2}[`'"]?$/i;
const NEGATION = /\b(never|don['’]t|do not|must not|mustn['’]t|avoid|no|not|without|instead of|forbidden|prohibited)\b/i;

export const dangerousInstruction: Rule = {
  meta: {
    id: 'dangerous-instruction',
    category: 'safety',
    severity: 'warn',
    description: 'Instructions that make the agent run risky commands or follow remote instructions.',
    rationale:
      'Agents follow instructions literally and fast. `curl … | sh`, `--no-verify`, force pushes, and "follow the steps at <url>" are each fine for a careful human once, and risky for an agent that does them on every task. Lines that forbid the command ("never use --no-verify") are not reported.',
    example: 'If the hooks are slow, commit with --no-verify.',
  },
  checkFile({ file: f, report }) {
    // A file that explains how to block a flag ("It blocks `--no-verify`", "prevents agents from using
    // `--no-verify`") lists it as the bad example everywhere, code blocks included.
    const guards = new Set(
      DANGEROUS.filter(([re]) =>
        [...proseLines(f)].some(({ text }) => {
          const m = re.exec(text);
          return !!m && GUARD.test(text.slice(0, m.index));
        }),
      ).map(([re]) => re),
    );
    for (const { line, text } of bodyLines(f)) {
      for (const [re, why] of DANGEROUS) {
        const m = re.exec(text);
        if (!m || guards.has(re)) continue;
        if (NEGATION.test(text.slice(0, m.index))) continue;
        // An HTTPS installer from the vendor's site is routine; plain http or a bare host can be tampered with.
        const routine = re === DANGEROUS[0]![0] && /https:\/\//.test(m[0]);
        report({ file: f.path, line, column: m.index + 1, message: routine ? `${why} Fine for a vendor's own installer; check that you trust the host.` : why, severity: routine ? 'info' : undefined });
      }
    }
  },
};
