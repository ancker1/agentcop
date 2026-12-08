import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ruleById, rules } from './rules/index.ts';
import { closest } from './text.ts';
import type { Config, Rule, RuleSetting, Severity } from './types.ts';

export const CONFIG_FILES = ['agentcop.config.json', '.agentcoprc.json', '.agentcoprc'];

export class ConfigError extends Error {}

export interface ResolvedRule {
  severity: Severity | 'off';
  /**
   * True when the user set a severity other than the rule's default, which then overrides the
   * severity of every finding. Setting the default severity (often just to pass options) keeps
   * per-finding severities: `["warn", { minChars: 100 }]` doesn't turn info findings into warnings.
   */
  explicit: boolean;
  options: Record<string, unknown>;
}

export function findConfig(root: string): { path: string; config: Config } | null {
  for (const name of CONFIG_FILES) {
    const p = join(root, name);
    if (existsSync(p)) return { path: p, config: parseConfig(readFileSync(p, 'utf8'), p) };
  }
  const pj = join(root, 'package.json');
  if (existsSync(pj)) {
    let pkg: { agentcop?: Config } | undefined;
    try {
      pkg = JSON.parse(readFileSync(pj, 'utf8')) as { agentcop?: Config };
    } catch {
      /* invalid package.json is not our problem */
    }
    // Validate outside the try, so mistakes in the "agentcop" block are reported, not swallowed.
    if (pkg?.agentcop) return { path: `${pj}#agentcop`, config: validate(pkg.agentcop, pj) };
  }
  return null;
}

export function loadConfigFile(path: string): Config {
  const p = resolve(path);
  if (!existsSync(p)) throw new ConfigError(`Config file not found: ${path}`);
  return parseConfig(readFileSync(p, 'utf8'), p);
}

function parseConfig(text: string, path: string): Config {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new ConfigError(`${path} is not valid JSON: ${(e as Error).message}`);
  }
  return validate(json, path);
}

const SEVERITIES = new Set(['off', 'error', 'warn', 'info']);

function validate(json: unknown, path: string): Config {
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new ConfigError(`${path} must contain a JSON object.`);
  const cfg = json as Config & Record<string, unknown>;
  for (const key of Object.keys(cfg)) {
    if (!['rules', 'ignore', '$schema'].includes(key)) throw new ConfigError(`${path}: unknown option "${key}". Use "rules" or "ignore".`);
  }
  if (cfg.ignore !== undefined && (!Array.isArray(cfg.ignore) || cfg.ignore.some((g) => typeof g !== 'string'))) {
    throw new ConfigError(`${path}: "ignore" must be an array of glob strings.`);
  }
  for (const [id, setting] of Object.entries(cfg.rules ?? {})) {
    if (!ruleById.has(id)) {
      const guess = closest(id, rules.map((r) => r.meta.id));
      throw new ConfigError(`${path}: unknown rule "${id}".${guess ? ` Did you mean "${guess}"?` : ''}`);
    }
    const sev = Array.isArray(setting) ? setting[0] : setting;
    if (typeof sev !== 'string' || !SEVERITIES.has(sev)) {
      throw new ConfigError(`${path}: rule "${id}" must be "off", "info", "warn" or "error" (optionally ["warn", { ...options }]).`);
    }
    if (Array.isArray(setting) && setting[1] !== undefined) {
      const defaults = ruleById.get(id)!.meta.defaults ?? {};
      if (!setting[1] || typeof setting[1] !== 'object' || Array.isArray(setting[1])) {
        throw new ConfigError(`${path}: the options for rule "${id}" must be an object.`);
      }
      for (const [opt, value] of Object.entries(setting[1])) {
        if (!(opt in defaults)) {
          const known = Object.keys(defaults);
          throw new ConfigError(`${path}: rule "${id}" has no option "${opt}".${known.length ? ` Options: ${known.join(', ')}.` : ''}`);
        }
        const want = typeOf(defaults[opt]);
        if (want !== 'unknown' && typeOf(value) !== want) {
          throw new ConfigError(`${path}: option "${opt}" of rule "${id}" must be a ${want}, got ${JSON.stringify(value)}.`);
        }
      }
    }
  }
  return cfg;
}

/** An option value's type, as config validation names it. */
function typeOf(v: unknown): 'number' | 'boolean' | 'string' | 'list' | 'object' | 'unknown' {
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') return typeof v as 'number' | 'boolean' | 'string';
  if (Array.isArray(v)) return 'list';
  if (v && typeof v === 'object') return 'object';
  return 'unknown';
}

/** The effective severity and options of a rule, built in or custom. */
export function resolveRule(rule: Rule, config: Config): ResolvedRule {
  const setting: RuleSetting | undefined = config.rules?.[rule.meta.id];
  const defaults = rule.meta.defaults ?? {};
  if (setting === undefined) return { severity: rule.meta.severity, explicit: false, options: { ...defaults } };
  const [severity, options] = Array.isArray(setting) ? [setting[0], setting[1] ?? {}] : [setting, {}];
  return { severity, explicit: severity !== rule.meta.severity, options: { ...defaults, ...options } };
}

export const STARTER_CONFIG = `{
  "rules": {
    "file-token-budget": ["warn", { "instructions": 2500 }],
    "always-loaded-budget": ["warn", { "maxTokens": 6000 }],
    "vague-instruction": "info"
  },
  "ignore": []
}
`;
