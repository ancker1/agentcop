// Official validators, run when asked (--official) and installed, with their findings merged into the report:
// - claude plugin validate (Claude Code) for plugins and marketplaces
// - skills-ref validate (the Agent Skills reference library) for skills
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, isAbsolute, join, posix, relative, sep } from 'node:path';
import { frontLine } from '../parse.ts';
import type { Project, ReportInput, Rule } from '../types.ts';

const TIMEOUT = 120_000;

/** The command to start a validator; an environment variable can replace it (tests, custom installs). */
const commandFor = (id: OfficialId) => process.env[id === 'claude-plugin-validate' ? 'AGENTCOP_CLAUDE_COMMAND' : 'AGENTCOP_SKILLS_REF_COMMAND'] || (id === 'claude-plugin-validate' ? 'claude' : 'skills-ref');

type OfficialId = 'claude-plugin-validate' | 'skills-ref';

/** True if the program a command starts can be found, without running it. */
function installed(command: string): boolean {
  const program = /^"([^"]+)"|^(\S+)/.exec(command.trim());
  const name = program?.[1] ?? program?.[2];
  if (!name) return false;
  if (name.includes('/') || name.includes('\\') || isAbsolute(name)) return existsSync(name);
  const exts = process.platform === 'win32' ? ['', ...(process.env['PATHEXT'] ?? '.EXE;.CMD;.BAT').split(';')] : [''];
  return (process.env['PATH'] ?? '').split(delimiter).some((dir) => dir && exts.some((e) => existsSync(join(dir, name + e))));
}

/** Which official validators are installed. */
export function officialAvailability(): Record<OfficialId, boolean> {
  return { 'claude-plugin-validate': installed(commandFor('claude-plugin-validate')), 'skills-ref': installed(commandFor('skills-ref')) };
}

function run(id: OfficialId, args: string[], cwd: string) {
  const line = [commandFor(id), ...args.map((a) => `"${a}"`)].join(' ');
  return spawnSync(line, { cwd, shell: true, encoding: 'utf8', timeout: TIMEOUT, windowsHide: true });
}

const firstLine = (s: string) => s.trim().split('\n')[0]?.trim().slice(0, 200) ?? '';

/** Line of a field: a frontmatter key in Markdown, or a `"key":` in JSON. */
function lineOf(project: Project, rel: string, field: string): number {
  const key = field.split(/[.[\]]/).filter(Boolean)[0];
  if (!key) return 1;
  const md = project.files.find((f) => f.path === rel);
  if (md) return frontLine(md, key);
  const text = project.read(rel);
  if (!text) return 1;
  const i = text.split(/\r?\n/).findIndex((l) => l.includes(`"${key}"`) && /"\s*:/.test(l));
  return i < 0 ? 1 : i + 1;
}

interface PluginEntry {
  file?: string;
  errors?: { path?: string; message?: string }[];
  warnings?: { path?: string; message?: string }[];
}

export const pluginValidator: Rule = {
  meta: {
    id: 'claude-plugin-validate',
    category: 'structure',
    severity: 'error',
    description: 'Runs `claude plugin validate` on each plugin and marketplace (with `--official`, when Claude Code is installed).',
    rationale:
      "Claude Code's own validator knows every manifest field, component format and runtime rule of the version you have installed. agentcop runs it on each folder with a `.claude-plugin/plugin.json` or `marketplace.json` and reports its errors and warnings next to its own findings.",
  },
  check({ project, report }) {
    if (!installed(commandFor('claude-plugin-validate'))) return;
    const dirs = new Set<string>();
    for (const name of ['plugin.json', 'marketplace.json']) {
      for (const p of project.pathsNamed(name)) {
        const m = /^(?:(.*)\/)?\.claude-plugin\/[^/]+$/.exec(p);
        if (m) dirs.add(m[1] ?? '');
      }
    }
    for (const dir of [...dirs].sort()) {
      const manifest = posix.join(dir || '.', '.claude-plugin', project.exists(posix.join(dir || '.', '.claude-plugin/plugin.json')) ? 'plugin.json' : 'marketplace.json');
      const res = run('claude-plugin-validate', ['plugin', 'validate', '--json', join(project.root, dir)], project.root);
      let parsed: { manifest?: PluginEntry; contents?: PluginEntry[] };
      try {
        parsed = JSON.parse(res.stdout);
      } catch {
        report({ file: manifest, line: 1, severity: 'warn', message: `agentcop could not read the output of claude plugin validate: ${firstLine(res.stderr || res.stdout || String(res.error ?? 'no output'))}` });
        continue;
      }
      for (const entry of [parsed.manifest, ...(parsed.contents ?? [])]) {
        if (!entry?.file) continue;
        const rel = relative(project.root, entry.file).split(sep).join('/');
        if (rel.startsWith('..') || isAbsolute(rel)) continue;
        const add = (items: PluginEntry['errors'], severity: ReportInput['severity']) => {
          for (const it of items ?? []) {
            if (!it.message) continue;
            report({ file: rel, line: lineOf(project, rel, it.path ?? ''), severity, message: `claude plugin validate: ${it.message}` });
          }
        };
        add(entry.errors, 'error');
        add(entry.warnings, 'warn');
      }
    }
  },
};

const SKILL_FIELDS = ['name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools'];

export const skillsRefValidator: Rule = {
  meta: {
    id: 'skills-ref',
    category: 'structure',
    severity: 'error',
    description: 'Runs `skills-ref validate` on each skill (with `--official`, when the Agent Skills reference library is installed).',
    rationale:
      'skills-ref is the reference validator of the Agent Skills standard, which Claude Code, Codex, Gemini CLI and other tools read. agentcop runs it on each skill folder and reports what it finds next to its own findings. Install it with `uv tool install skills-ref` or `pipx install skills-ref`.',
  },
  check({ project, report }) {
    if (!installed(commandFor('skills-ref'))) return;
    for (const file of project.files) {
      if (file.kind !== 'skill') continue;
      const dir = posix.dirname(file.path);
      const res = run('skills-ref', ['validate', join(project.root, dir)], project.root);
      if (res.status === 0) continue;
      const errors = (res.stderr ?? '').split(/\r?\n/).flatMap((l) => /^\s+- (.+)$/.exec(l)?.[1] ?? []);
      if (errors.length === 0) {
        report({ file: file.path, line: 1, severity: 'warn', message: `agentcop could not read the output of skills-ref: ${firstLine(res.stderr || res.stdout || String(res.error ?? 'no output'))}` });
        continue;
      }
      for (const message of errors) {
        const lower = message.toLowerCase();
        const field = SKILL_FIELDS.map((f) => ({ f, i: lower.search(new RegExp(`\\b${f}\\b`)) })).filter((x) => x.i >= 0).sort((a, b) => a.i - b.i)[0]?.f;
        report({ file: file.path, line: field ? frontLine(file, field) : 1, message: `skills-ref: ${message}` });
      }
    }
  },
};

/** Not run by default: `lint(root, { official: true })` or `--official` adds them. */
export const officialRules: Rule[] = [pluginValidator, skillsRefValidator];
