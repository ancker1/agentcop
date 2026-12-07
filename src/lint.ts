import { writeFileSync } from 'node:fs';
import { resolveRule } from './config.ts';
import { alwaysLoadedContext } from './imports.ts';
import { loadProject, type LoadOptions } from './project.ts';
import { rules as allRules } from './rules/index.ts';
import { computeScore } from './score.ts';
import type { AgentFile, Config, Finding, Fix, LintResult, Project, Rule } from './types.ts';

const DISABLE_RE = /<!--\s*agentcop-disable(-next-line|-line)?\b([^>]*?)-->/g;

interface Suppressions {
  file: Set<string> | 'all' | null;
  lines: Map<number, Set<string> | 'all'>;
}

function suppressions(f: AgentFile): Suppressions {
  const s: Suppressions = { file: null, lines: new Map() };
  f.lines.forEach((text, i) => {
    DISABLE_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = DISABLE_RE.exec(text))) {
      const ids = m[2]!.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
      const target: Set<string> | 'all' = ids.length ? new Set(ids) : 'all';
      if (!m[1]) {
        if (target === 'all' || s.file === 'all') s.file = 'all';
        else s.file = new Set([...(s.file ?? []), ...target]);
      } else {
        const line = m[1] === '-next-line' ? i + 2 : i + 1;
        const prev = s.lines.get(line);
        s.lines.set(line, target === 'all' || prev === 'all' ? 'all' : new Set([...(prev ?? []), ...target]));
      }
    }
  });
  return s;
}

function suppressed(sup: Suppressions | undefined, f: Finding): boolean {
  if (!sup) return false;
  const has = (x: Set<string> | 'all' | null | undefined) => x === 'all' || (x instanceof Set && x.has(f.ruleId));
  return has(sup.file) || has(sup.lines.get(f.line));
}

export interface LintOptions extends LoadOptions {
  config?: Config;
  fix?: boolean;
  /** Use only these rules (for tests and the API). Defaults to all rules. */
  rules?: Rule[];
}

export function runRules(project: Project, config: Config, rules: Rule[] = allRules): Finding[] {
  const findings: Finding[] = [];
  const sups = new Map(project.files.map((f) => [f.path, suppressions(f)]));
  for (const rule of rules) {
    const r = resolveRule(rule.meta.id, config);
    if (r.severity === 'off') continue;
    const severity = r.severity;
    try {
      rule.check({
        project,
        options: r.options,
        report: (input) => {
          const finding: Finding = {
            ruleId: rule.meta.id,
            severity: r.explicit ? severity : (input.severity ?? severity),
            message: input.message,
            file: input.file,
            line: input.line,
            column: input.column ?? 1,
            fix: input.fix,
          };
          if (!suppressed(sups.get(finding.file), finding)) findings.push(finding);
        },
      });
    } catch (e) {
      findings.push({ ruleId: rule.meta.id, severity: 'error', message: `Rule crashed: ${(e as Error).message}. Please report this.`, file: project.files[0]?.path ?? '.', line: 1, column: 1 });
    }
  }
  const order = { error: 0, warn: 1, info: 2 };
  return findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column || order[a.severity] - order[b.severity]);
}

/** Apply non-overlapping fixes, last first so offsets stay valid. Returns the new text and how many applied. */
export function applyFixes(text: string, fixes: Fix[]): { text: string; applied: number } {
  const sorted = [...fixes].sort((a, b) => b.start - a.start || b.end - a.end);
  let out = text;
  let applied = 0;
  let floor = Infinity;
  for (const fx of sorted) {
    if (fx.end > floor) continue;
    out = out.slice(0, fx.start) + fx.text + out.slice(fx.end);
    floor = fx.start;
    applied++;
  }
  return { text: out, applied };
}

export function lint(root: string, opts: LintOptions = {}): LintResult {
  const config = opts.config ?? {};
  const load = () => loadProject(root, { ignore: config.ignore, files: opts.files });
  let project = load();
  let findings = runRules(project, config, opts.rules);
  let fixed = 0;

  if (opts.fix) {
    // A few passes, since one fix can reveal or unblock another.
    for (let pass = 0; pass < 3; pass++) {
      const byFile = new Map<string, Fix[]>();
      for (const f of findings) if (f.fix) byFile.set(f.file, [...(byFile.get(f.file) ?? []), f.fix]);
      if (byFile.size === 0) break;
      for (const [path, fixes] of byFile) {
        const file = project.files.find((x) => x.path === path)!;
        const { text, applied } = applyFixes(file.text, fixes);
        fixed += applied;
        // Offsets are into the LF-normalized text; write back with the file's own line endings.
        const crlf = /\r\n/.test(project.read(path) ?? '');
        writeFileSync(file.absPath, crlf ? text.replace(/\n/g, '\r\n') : text);
      }
      project = load();
      findings = runRules(project, config, opts.rules);
    }
  }

  return {
    root: project.root,
    files: project.files,
    findings,
    score: computeScore(findings, project.files.length),
    alwaysLoadedTokens: alwaysLoadedContext(project).total,
    fixed,
  };
}
