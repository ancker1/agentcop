// Rules for how a skill is packaged: the files it runs and reads must ship inside it.
import { posix } from 'node:path';
import { bodyLines } from '../parse.ts';
import { fileDir, unitOf } from '../project.ts';
import type { AgentFile, Project, Rule } from '../types.ts';

const isSkill = (f: AgentFile) => f.kind === 'skill' && posix.basename(f.path) === 'SKILL.md';
/** Skills in a tool's folder (`.claude/`, `.agents/`, `.gemini/`) belong to this repo; others are meant to be installed elsewhere. */
const isPortable = (f: AgentFile) => !/(^|\/)\.[\w-]+\//.test(f.path);
const hasPlugin = (project: Project, dir: string) => project.exists(posix.join(dir || '.', '.claude-plugin/plugin.json'));

const KNOWN_VARS = new Set(['CLAUDE_SKILL_DIR', 'CLAUDE_PLUGIN_ROOT', 'CLAUDE_PLUGIN_DATA']);
const VAR_PATH = /\$\{(CLAUDE_(?:SKILL|PLUGIN)_[A-Z_]+)\}((?:\/[\w@.+-]+)*)/g;
const RUN =
  /(?:^|[\s`'"(;&|])(?:python3?|node|bash|sh|zsh|uv run|bun(?: run)?|deno run(?: -A)?|tsx|npx tsx|ruby|perl)\s+((?:\.\/)?[\w@.+-]+(?:\/[\w@.+-]+)+\.(?:py|[cm]?js|ts|sh|rb|pl))(?=[\s`'")]|$)/g;

export const skillMissingFile: Rule = {
  meta: {
    id: 'skill-missing-file',
    category: 'stale',
    severity: 'warn',
    description: 'Scripts and files a skill runs must ship inside the skill (or its plugin).',
    rationale:
      'A skill is installed on its own: copied into `~/.claude/skills/`, or installed with its plugin. A command that runs `${CLAUDE_SKILL_DIR}/scripts/x.py` fails when that file is not in the skill\'s folder, and a portable skill that runs `scripts/x.py` from the repo root works for its author and fails for everyone who installs it. Claude Code substitutes `${CLAUDE_SKILL_DIR}`, `${CLAUDE_PLUGIN_ROOT}` and `${CLAUDE_PLUGIN_DATA}` in skills; any other `${CLAUDE_SKILL_...}` name is left to the shell, which expands it to nothing. Skills in `.claude/`, `.agents/` and other tool folders run in this repo, so their paths are checked by `broken-path-reference` instead.',
    example: 'Run `python ${CLAUDE_SKILL_DIR}/scripts/fill.py` (the skill has no scripts/ folder).',
  },
  check({ project, report }) {
    for (const f of project.files) {
      if (!isSkill(f)) continue;
      const dir = fileDir(f);
      const unit = unitOf(project, f);
      const plugin = hasPlugin(project, unit);
      const distributed = plugin || project.exists('.claude-plugin/marketplace.json');
      const unknownSeen = new Set<string>();
      for (const { line, text } of bodyLines(f)) {
        const seen = new Set<string>();
        const once = (key: string) => !seen.has(key) && !!seen.add(key);
        for (const m of text.matchAll(VAR_PATH)) {
          const [written, name, tail = ''] = m as unknown as [string, string, string?];
          const rel = tail.replace(/^\//, '');
          if (!KNOWN_VARS.has(name)) {
            if (!unknownSeen.has(name) && unknownSeen.add(name)) report({ file: f.path, line, message: `\`\${${name}}\` is not a variable Claude Code substitutes in skills, so the shell expands it to nothing and the path starts at \`/\`. Use \`\${CLAUDE_SKILL_DIR}\` for the skill's folder or \`\${CLAUDE_PLUGIN_ROOT}\` for its plugin.` });
            continue;
          }
          if (!rel || name === 'CLAUDE_PLUGIN_DATA' || !once(written)) continue;
          if (name === 'CLAUDE_SKILL_DIR' && !project.exists(posix.join(dir || '.', rel))) {
            report({ file: f.path, line, message: `\`${written}\` is not in the skill's folder (\`${dir || '.'}\`), so the command fails. Add the file to the skill, or fix the path.` });
          } else if (name === 'CLAUDE_PLUGIN_ROOT' && plugin && !project.exists(posix.join(unit || '.', rel))) {
            report({ file: f.path, line, message: `\`${written}\` is not in the plugin (\`${unit || '.'}\`), so the command fails. Add the file to the plugin, or fix the path.` });
          }
        }
        if (!isPortable(f) || !distributed) continue;
        for (const m of text.matchAll(RUN)) {
          const written = m[1]!;
          const clean = written.replace(/^\.\//, '');
          if (project.exists(posix.join(dir || '.', clean)) || !once(written)) continue;
          // Written from the repo root, the path may lead into the skill's own folder: it ships, just addressed oddly.
          const where = [...new Set([unit, ''])].find((r) => project.exists(posix.join(r || '.', clean)));
          if (where === undefined || posix.join(where || '.', clean).startsWith(`${dir}/`)) continue;
          const place = where ? `in \`${where}\`` : 'at the repo root';
          report({ file: f.path, line, message: `\`${written}\` is not in the skill's folder. It works in this repo only because it is ${place}; installed copies of the skill do not have it. Move it into \`${dir}/\` and run it from there.` });
        }
      }
    }
  },
};

const NOT_FOR_CLAUDE = /^(?:README|LICENSE|LICENCE|CHANGELOG|CONTRIBUTING|AGENTS|CLAUDE|SKILL)(?:\.[\w-]+)*$/i;

export const skillUnreferencedFile: Rule = {
  meta: {
    id: 'skill-unreferenced-file',
    category: 'structure',
    severity: 'info',
    description: 'Reference files in a skill should be mentioned by SKILL.md, or by a file it mentions.',
    rationale:
      'Claude reads a skill\'s extra files only when SKILL.md (or a file SKILL.md points to) tells it they exist and when to read them. A Markdown file in the skill\'s folder that nothing mentions is never read: dead weight in every install, or instructions the author thinks Claude follows. README, LICENSE and CHANGELOG files are for people and are not reported.',
    example: 'skills/pdf/references/api.md exists, and SKILL.md links only to references/forms.md.',
  },
  check({ project, report }) {
    const all = project.allPaths();
    if (!all) return;
    const skills = project.files.filter(isSkill);
    const skillDirs = new Set(skills.map((s) => fileDir(s)));
    for (const s of skills) {
      const dir = fileDir(s);
      if (!dir) continue;
      // The skill's own files: not the SKILL.md, and not inside a nested skill.
      const own = all.filter((p) => p.startsWith(`${dir}/`) && p !== s.path && ![...ancestorsWithin(p, dir)].some((d) => skillDirs.has(d)));
      const texts = own.filter((p) => /\.(?:md|mdx|txt|py|[cm]?js|ts|sh)$/i.test(p)).map((p) => [p, project.read(p) ?? ''] as const);
      const unmentioned = new Map<string, string[]>();
      for (const p of own) {
        const name = posix.basename(p);
        if (!/\.mdx?$/i.test(name) || NOT_FOR_CLAUDE.test(name)) continue;
        const rel = posix.relative(dir, p);
        // A folder written as a path (`references/`, `/themes`, `rules/*.md`) points at every file in it.
        const folders = [...ancestorsWithin(p, dir)].map((d) => posix.relative(dir, d));
        // The folder on its own, not as the start of one file's path (`references/forms.md`).
        const folderRes = folders.map((d) => new RegExp(String.raw`(?:/${escape(d)}(?![\w/.-])|\b${escape(d)}/(?![\w.-])|\`${escape(d)}\`)`));
        // A distinctive name without its extension (`async-parallel` for rules/async-parallel.md) is a mention too.
        const stem = name.replace(/\.mdx?$/i, '');
        const stemRe = /[-_]/.test(stem) || stem.length >= 10 ? new RegExp(String.raw`(?<![\w-])${escape(stem)}(?![\w-])`) : null;
        const mentioned = (t: string) => t.includes(name) || t.includes(rel) || folderRes.some((re) => re.test(t)) || !!stemRe?.test(t);
        if (mentioned(s.text) || texts.some(([q, t]) => q !== p && mentioned(t))) continue;
        const folder = posix.dirname(rel);
        unmentioned.set(folder, [...(unmentioned.get(folder) ?? []), rel]);
      }
      for (const [folder, rels] of unmentioned) {
        // Several unmentioned files in one folder: one finding for the folder.
        const what = rels.length > 2 && folder !== '.' ? `\`${folder}/\` (${rels.length} files)` : null;
        for (const rel of what ? [null] : rels) {
          const subject = what ?? `\`${rel}\``;
          report({ file: s.path, line: 1, message: `${subject} ${what ? 'are' : 'is'} in the skill's folder, but SKILL.md never mentions ${what ? 'them' : 'it'}, so Claude does not know to read ${what ? 'them' : 'it'}. Link ${what ? 'the folder' : 'it'} from SKILL.md with a line saying when to read ${what ? 'them' : 'it'}, or delete ${what ? 'them' : 'it'}.` });
        }
      }
    }
  },
};

/** Folders between a path and a root folder, exclusive of both. */
function* ancestorsWithin(path: string, root: string): Generator<string> {
  let d = posix.dirname(path);
  while (d.length > root.length && d.startsWith(`${root}/`)) {
    yield d;
    d = posix.dirname(d);
  }
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
