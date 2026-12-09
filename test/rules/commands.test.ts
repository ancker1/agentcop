import { describe, expect, it } from 'vitest';
import { check, fixed, skill } from '../helpers.ts';

describe('unknown-script', () => {
  const pkg = JSON.stringify({ scripts: { 'test:unit': 'vitest', build: 'tsc', lint: 'eslint .' } });
  it('flags missing npm scripts and suggests similar ones', () => {
    const f = check('unknown-script', { 'package.json': pkg, 'CLAUDE.md': 'Run `npm test` and `npm run biuld`, then `pnpm lint`.\n' });
    expect(f.map((x) => x.message)).toEqual([expect.stringMatching(/`test:unit`/), expect.stringMatching(/Did you mean `build`/)]);
  });
  it('checks code blocks and make targets', () => {
    const f = check('unknown-script', { 'package.json': pkg, Makefile: 'build:\n\ttsc\n', 'CLAUDE.md': '```sh\nnpm run deploy\nmake test\n```\nMake sure `make build` works.\n' });
    expect(f.map((x) => x.message)).toEqual([expect.stringMatching(/deploy/), expect.stringMatching(/make test/)]);
  });
  it('skips workspace commands, builtins and repos without package.json', () => {
    expect(check('unknown-script', { 'package.json': pkg, 'CLAUDE.md': 'Run `npm run dev -w web`, `pnpm install`, `yarn add x`.\n' })).toEqual([]);
    expect(check('unknown-script', { 'CLAUDE.md': 'Run `npm run dev`.\n' })).toEqual([]);
  });
  it('treats bare pnpm/yarn words in prose as prose', () => {
    expect(check('unknown-script', { 'package.json': pkg, 'CLAUDE.md': 'A pnpm monorepo (pnpm through corepack); yarn berry is not used.\n' })).toEqual([]);
  });
  it('skips skills shipped outside .claude', () => {
    expect(check('unknown-script', { 'package.json': pkg, 'skills/x/SKILL.md': skill('name: x', 'Run `npm run dev`.') })).toEqual([]);
  });
});

describe('package-manager-mismatch', () => {
  it('flags npm commands in a pnpm repo and fixes them', () => {
    const files = { 'package.json': '{}', 'pnpm-lock.yaml': '', 'CLAUDE.md': 'Run `npm install`, `npm install zod`, `npm run dev`, `npm ci`.\nRun npm install to set up.\n' };
    expect(check('package-manager-mismatch', files)).toHaveLength(5);
    expect(fixed('package-manager-mismatch', files, 'CLAUDE.md')).toBe('Run `pnpm install`, `pnpm add zod`, `pnpm run dev`, `pnpm install --frozen-lockfile`.\nRun pnpm install to set up.\n');
  });
  it('uses the packageManager field and ignores global installs', () => {
    expect(check('package-manager-mismatch', { 'package.json': '{"packageManager":"yarn@4.0.0"}', 'CLAUDE.md': '`npm i -g agentcop`\n' })).toEqual([]);
  });
  it('flags pnpm commands in an npm repo', () => {
    expect(fixed('package-manager-mismatch', { 'package.json': '{}', 'package-lock.json': '{}', 'CLAUDE.md': '`pnpm add zod` then `yarn run build`\n' }, 'CLAUDE.md')).toBe('`npm install zod` then `npm run build`\n');
  });
  it('does nothing when the package manager is ambiguous', () => {
    expect(check('package-manager-mismatch', { 'package.json': '{}', 'pnpm-lock.yaml': '', 'yarn.lock': '', 'CLAUDE.md': 'npm install\n' })).toEqual([]);
  });
});

describe('package-manager-mismatch (regressions from real repos)', () => {
  const pnpmRepo = { 'package.json': '{"scripts":{"test":"vitest"}}', 'pnpm-lock.yaml': '' };

  it('does not turn `npm install -D x` into an invalid pnpm command', () => {
    const files = { ...pnpmRepo, 'CLAUDE.md': 'Add deps with `npm install -D vitest`.\n' };
    expect(check('package-manager-mismatch', files)).toEqual([expect.objectContaining({ fix: undefined })]);
    expect(fixed('package-manager-mismatch', files, 'CLAUDE.md')).toBe('Add deps with `npm install -D vitest`.\n');
  });

  it('skips lines that already forbid the other package manager', () => {
    const files = { ...pnpmRepo, 'CLAUDE.md': 'Use pnpm; never npm install.\nUse `pnpm add` instead of `npm install`.\n' };
    expect(check('package-manager-mismatch', files)).toEqual([]);
  });

  it('judges package managers per project and only in code', () => {
    const files = {
      'package.json': '{}',
      'pnpm-lock.yaml': '',
      'templates/t/package-lock.json': '{}',
      'templates/t/AGENTS.md': 'Run `npm install` then `npm run build`.\n',
      'CLAUDE.md': 'A single npm install updates the suite. Users run `npm install @acme/<package>`.\nRun `npm test`, then `npm install`.\n',
    };
    expect(check('package-manager-mismatch', files).map((x) => [x.file, x.severity])).toEqual([
      ['CLAUDE.md', 'info'],
      ['CLAUDE.md', 'warn'],
    ]);
  });
});

describe('unknown-script (regressions from real repos)', () => {
  const pkg = (scripts: Record<string, string>) => JSON.stringify({ scripts });

  it('treats an all-caps script name as a placeholder (cline)', () => {
    const files = { 'package.json': pkg({ build: 'tsc' }), '.clinerules/general.md': 'Use bun: emit `bun run X` and `npm run SCRIPT_NAME`, never `npm run lnt`.\n' };
    expect(check('unknown-script', files).map((f) => f.message)).toEqual([expect.stringMatching(/`lnt`/)]);
  });

  it('does not treat binaries or files as scripts', () => {
    const files = {
      'package.json': '{"scripts":{"test":"vitest"},"devDependencies":{"some-cli":"1"}}',
      'yarn.lock': '',
      'CLAUDE.md': 'Typecheck with `yarn tsc --noEmit`, run `yarn some-cli`, then `bun run src/index.ts`. Lint with `yarn lnt`.\n',
    };
    expect(check('unknown-script', files).map((x) => x.message)).toEqual([expect.stringMatching(/`lnt`/)]);
  });

  it('accepts scripts and binaries from any package in a monorepo', () => {
    const files = {
      'package.json': '{"scripts":{"build":"tsc"}}',
      'pnpm-lock.yaml': '',
      'packages/e2e/package.json': '{"scripts":{"test:e2e":"playwright test"}}',
      'packages/cli/package.json': '{"name":"@acme/mycli","bin":{"mycli":"x.js"}}',
      'CLAUDE.md': '```sh\ncd packages/e2e && pnpm test:e2e\npnpm mycli dev\n├── package.json   ← pnpm overrides\npnpm run biuld\n```\n',
    };
    expect(check('unknown-script', files).map((x) => x.message)).toEqual([expect.stringMatching(/biuld.*`build`/)]);
  });

  it('ignores scripts defined only in test fixtures', () => {
    const files = { 'package.json': '{"scripts":{}}', 'test/fixtures/x/package.json': '{"scripts":{"deploy":"x"}}', 'CLAUDE.md': 'Run `npm run deploy`.\n' };
    expect(check('unknown-script', files)).toHaveLength(1);
  });

  it('checks make targets against the Makefile next to the file (langgenius/dify)', () => {
    const files = {
      Makefile: 'type-check:\n\techo\n',
      'agent/Makefile': 'fix:\n\techo\ntypecheck:\n\techo\n',
      'agent/AGENTS.md': '- Fix: `make fix`\n- Types: `make typecheck`\n- Missing: `make nope`\n',
    };
    expect(check('unknown-script', files).map((f) => f.line)).toEqual([3]);
  });

  it('ignores comments in code blocks (mui, expo, posthog)', () => {
    const files = {
      'package.json': pkg({ build: 'x' }),
      'pnpm-lock.yaml': '',
      'CLAUDE.md': '```sh\n# note no `--`, pnpm forwards args directly\nX=$(node -p 1)  # a pnpm on PATH can be newer\npnpm build\npnpm nope\n```\n',
    };
    expect(check('unknown-script', files).map((f) => f.line)).toEqual([5]);
  });

  it("knows pnpm's own commands and script families (expo, vscode)", () => {
    const files = { 'package.json': pkg({ watch: 'x' }), 'CLAUDE.md': 'Run `pnpm dedupe`.\n\n- `pnpm run watch:*`: watch modes\n- `npm run test:<name>`\n' };
    expect(check('unknown-script', files)).toEqual([]);
  });
});
