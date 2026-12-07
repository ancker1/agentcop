import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach } from 'vitest';
import { lint } from '../src/lint.ts';
import { ruleById } from '../src/rules/index.ts';
import type { Config, Finding } from '../src/types.ts';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/** Create a temporary repo from a map of path -> content. */
export function repo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'agentcop-'));
  dirs.push(root);
  for (const [p, content] of Object.entries(files)) {
    const abs = join(root, p);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return root;
}

/** Lint a temporary repo with a single rule and return its findings. */
export function check(ruleId: string, files: Record<string, string>, config: Config = {}): Finding[] {
  const rule = ruleById.get(ruleId);
  if (!rule) throw new Error(`no rule ${ruleId}`);
  return lint(repo(files), { config, rules: [rule] }).findings;
}

/** Run --fix with a single rule and return the content of one file afterwards. */
export function fixed(ruleId: string, files: Record<string, string>, path: string): string {
  const root = repo(files);
  lint(root, { fix: true, rules: [ruleById.get(ruleId)!] });
  return readFileSync(join(root, path), 'utf8');
}

export const skill = (front: string, body = 'Do the thing.\n') => `---\n${front}\n---\n\n${body}`;
