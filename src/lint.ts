import { writeFileSync } from 'node:fs';
import { resolveRule } from './config.ts';
import { alwaysLoadedContext } from './imports.ts';
import { loadProject, type LoadOptions } from './project.ts';
import { officialRules, rules as allRules } from './rules/index.ts';
import { computeScore } from './score.ts';
import { disableComments } from './suppress.ts';
import type { AgentFile, Config, Finding, Fix, LintResult, Project, ReportInput, Rule } from './types.ts';

interface Suppressions {
  file: Set<string> | 'all' | null;
  lines: Map<number, Set<string> | 'all'>;
}

function suppressions(f: AgentFile): Suppressions {
  const s: Suppressions = { file: null, lines: new Map() };
  for (const c of disableComments(f)) {
    const target: Set<string> | 'all' = c.ids.length ? new Set(c.ids) : 'all';
    if (c.scope === 'file') {
      if (target === 'all' || s.file === 'all') s.file = 'all';
      else s.file = new Set([...(s.file ?? []), ...target]);
    } else {
      const prev = s.lines.get(c.scope);
      s.lines.set(c.scope, target === 'all' || prev === 'all' ? 'all' : new Set([...(prev ?? []), ...target]));
    }
  }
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
  /** Also run the official validators (claude plugin validate, skills-ref) that are installed. */
  official?: boolean;
}

export function runRules(project: Project, config: Config, rules: Rule[] = allRules): Finding[] {
  const findings: Finding[] = [];
  const sups = new Map(project.files.map((f) => [f.path, suppressions(f)]));
  const ruleIds = new Set([...allRules, ...officialRules, ...rules].map((r) => r.meta.id));
  for (const rule of rules) {
    const r = resolveRule(rule, config);
    if (r.severity === 'off') continue;
    const severity = r.severity;
    const report = (input: ReportInput) => {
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
    };
    const crashed = (e: unknown, file: string) =>
      findings.push({ ruleId: rule.meta.id, severity: 'error', message: `Rule crashed: ${(e as Error).message}. Please report this.`, file, line: 1, column: 1 });
    if (rule.check) {
      try {
        rule.check({ project, options: r.options, ruleIds, report });
      } catch (e) {
        crashed(e, project.files[0]?.path ?? project.configs[0]?.path ?? '.');
      }
      continue;
    }
    if (rule.checkFile) {
      const kinds = rule.meta.kinds;
      for (const file of project.files) {
        if (kinds && !kinds.includes(file.kind)) continue;
        try {
          rule.checkFile({ project, file, options: r.options, ruleIds, report: (input) => report({ ...input, file: input.file ?? file.path }) });
        } catch (e) {
          // One file's crash should not hide the rule's findings in every other file.
          crashed(e, file.path);
        }
      }
    }
    if (rule.checkConfig) {
      const kinds = rule.meta.configKinds;
      for (const config of project.configs) {
        if (kinds && !kinds.includes(config.kind)) continue;
        try {
          rule.checkConfig({ project, config, options: r.options, ruleIds, report: (input) => report({ ...input, file: input.file ?? config.path }) });
        } catch (e) {
          crashed(e, config.path);
        }
      }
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

/**
 * Fix offsets point into the text with `\r\n` turned into `\n`. Map them onto the file as it is on
 * disk, so line endings outside the fix stay as they were, even in a file that mixes them. New
 * lines in the replacement take the ending of the line the fix starts on.
 */
function toRawFix(raw: string, fx: Fix): Fix {
  if (!raw.includes('\r')) return fx;
  const toRaw = (offset: number) => {
    let normalized = 0;
    let i = 0;
    for (; i < raw.length && normalized < offset; i++) {
      if (raw[i] === '\r' && raw[i + 1] === '\n') continue;
      normalized++;
    }
    return i;
  };
  const start = toRaw(fx.start);
  const lineEnd = raw.indexOf('\n', start);
  const eol = lineEnd > 0 && raw[lineEnd - 1] === '\r' ? '\r\n' : '\n';
  return { start, end: toRaw(fx.end), text: eol === '\n' ? fx.text : fx.text.replace(/\n/g, '\r\n') };
}

export function lint(root: string, opts: LintOptions = {}): LintResult {
  const config = opts.config ?? {};
  const load = () => loadProject(root, { ignore: config.ignore, files: opts.files, pathBudget: opts.pathBudget, contents: opts.contents });
  let project = load();
  const rules = opts.rules ?? (opts.official ? [...allRules, ...officialRules] : allRules);
  let findings = runRules(project, config, rules);
  let fixed = 0;

  if (opts.fix) {
    // A few passes, since one fix can reveal or unblock another.
    for (let pass = 0; pass < 3; pass++) {
      const byFile = new Map<string, Fix[]>();
      for (const f of findings) if (f.fix) byFile.set(f.file, [...(byFile.get(f.file) ?? []), f.fix]);
      if (byFile.size === 0) break;
      for (const [path, fixes] of byFile) {
        const file = project.files.find((x) => x.path === path) ?? project.configs.find((x) => x.path === path);
        if (!file) continue;
        const raw = project.read(path) ?? file.text;
        const { text, applied } = applyFixes(raw, fixes.map((fx) => toRawFix(raw, fx)));
        fixed += applied;
        writeFileSync(file.absPath, text);
      }
      project = load();
      findings = runRules(project, config, rules);
    }
  }

  return {
    root: project.root,
    files: project.files,
    configs: project.configs,
    findings,
    score: computeScore(findings, project.files.length + project.configs.length),
    alwaysLoadedTokens: alwaysLoadedContext(project).total,
    fixed,
  };
}
