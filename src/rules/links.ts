import { posix } from 'node:path';
import { findImports } from '../imports.ts';
import { fileDir, isRepoSpecific, unitOf } from '../project.ts';
import type { Rule } from '../types.ts';
import { fromTemplate, movedTo, resolveFrom } from './references.ts';

export const brokenLink: Rule = {
  meta: {
    id: 'broken-link',
    category: 'stale',
    severity: 'error',
    fixable: true,
    description: 'Relative markdown links must point to files that exist.',
    rationale:
      'Skills and instruction files point the agent at other files ("see [the API guide](docs/api.md)"). When the target was moved or deleted, the agent either wastes turns searching or carries on without the guidance. In a repo\'s own files, a link that works from the repo root is accepted, since agents resolve paths from there, and so is a file generated from a template next to it (`x.md.j2`). When a file with the same name exists elsewhere, the message suggests it, and `--fix` rewrites the link if it is the only file of that name in the repo.',
    example: 'See [deployment](docs/deploy.md) before releasing.',
  },
  checkFile({ file: f, project, report }) {
    // Links, images and reference definitions, as a CommonMark parser reads them: not in code, not in HTML comments.
    for (const { target: t, line, column: col, targetOffset } of f.markdown.links) {
      const text = f.lines[line - 1] ?? '';
      if (/^[a-z][a-z0-9+.-]*:/i.test(t) || t.startsWith('#') || t.startsWith('//') || /^\.{3,}$/.test(t)) continue;
      // `/docs/app/glossary#prerendering`, `/experiments/42`: a site or app URL, not a file.
      if (t.startsWith('/') && !/\.[A-Za-z0-9]{1,10}(?:[#?].*)?$/.test(t)) continue;
      // `[TEAM-123](<ticket url>)`: words with spaces and no slash or extension are a placeholder.
      if (/\s/.test(t) && !/[/.]/.test(t)) continue;
      // `../blob/master/CONTRIBUTING.md`: relative to a GitHub page, not to the file.
      if (/(?:^|\/)(?:blob|tree)\/[^/]+\//.test(t)) continue;
      // Templates: `[x](URL)`, `{track-id}`, or a line with `${LICENSE}` / `{{name}}` placeholders.
      if (/^(?:URL|URI|LINK|PATH|TODO|TBD|HREF)$/.test(t) ||/[{}]/.test(t.replace(/\$\{CLAUDE_[A-Z_]+\}/g, '')) || /\$\{(?!CLAUDE_)|\{\{/.test(text)) continue;
      // Claude Code substitutes these when it loads the skill.
      const rootRel = (d: string) => (d ? `/${d}` : '');
      let path = t
        .replace(/\$\{CLAUDE_SKILL_DIR\}/g, rootRel(fileDir(f)))
        .replace(/\$\{CLAUDE_PLUGIN_ROOT\}/g, rootRel(unitOf(project, f)))
        .replace(/[#?].*$/, '');
      if (path.includes('$')) continue;
      if (!path) continue;
      try {
        path = decodeURIComponent(path);
      } catch {
        /* keep as written */
      }
      const resolved = resolveFrom(f, path);
      if (resolved.startsWith('..')) continue;
      if (project.exists(resolved) || fromTemplate(project, resolved)) continue;
      // Agents resolve paths from the working directory, so in a repo's own files a link written
      // from the repo root (`[style](.agents/code-style.md)` in .claude/agents/) works for them.
      const fromRoot = posix.normalize(path.replace(/^\/+/, ''));
      if (isRepoSpecific(f) && !path.startsWith('..') && project.exists(fromRoot)) continue;
      const moved = t.includes('$') ? undefined : movedTo(project, path);
      if (!moved) {
        report({ file: f.path, line, column: col, message: `Link target \`${t}\` does not exist.` });
        continue;
      }
      const anchor = /[#?].*$/.exec(t)?.[0] ?? '';
      const target = posix.relative(fileDir(f) || '.', moved.path) + (path.endsWith('/') ? '/' : '') + anchor;
      report({
        file: f.path,
        line,
        column: col,
        message: `Link target \`${t}\` does not exist. Did you mean \`${target}\`?`,
        fix: moved.unique && targetOffset >= 0 ? { start: targetOffset, end: targetOffset + t.length, text: target } : undefined,
      });
    }
  },
};

export const brokenImport: Rule = {
  meta: {
    id: 'broken-import',
    category: 'stale',
    severity: 'error',
    description: '`@path` imports in CLAUDE.md, GEMINI.md and Claude rules must point to files that exist.',
    rationale:
      'Claude Code and Gemini CLI expand `@path/to/file` into the file\'s contents. A missing target is skipped silently, so the instructions you think are loaded are not. Text such as `@types/node` in prose is also read as an import; put it in backticks.',
    example: 'Architecture: @docs/architecture.md',
  },
  checkFile({ file: f, project, report }) {
    for (const ref of findImports(f)) {
      if (!ref.resolved || ref.resolved.startsWith('..')) continue;
      // `@babel/parser` and `@scope/pkg` are npm packages; an import that is meant has an extension.
      if (!/\.[A-Za-z0-9]{1,8}$/.test(ref.raw)) continue;
      if (!project.exists(ref.resolved)) {
        report({ file: f.path, line: ref.line, column: ref.column, message: `Import \`@${ref.raw}\` points to a file that doesn't exist, so nothing is loaded. If it isn't meant as an import, wrap it in backticks.` });
      }
    }
  },
};
