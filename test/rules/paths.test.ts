import { describe, expect, it } from 'vitest';
import { check, fixed, skill } from '../helpers.ts';

const goodDesc = 'description: Fill and merge PDF forms. Use when the user mentions a .pdf file or a form.';

describe('broken-path-reference', () => {
  it('flags missing paths in code spans', () => {
    const f = check('broken-path-reference', { 'CLAUDE.md': 'Handlers in `src/handlers/`, routes in `src/routes.ts`.\n', 'src/routes.ts': '' });
    expect(f).toHaveLength(1);
    expect(f[0]!.message).toMatch(/src\/handlers\//);
  });
  // anthropics/skills claude-api and modelcontextprotocol/servers AGENTS.md.
  it('skips paths the text says are optional or deleted', () => {
    const files = {
      'CLAUDE.md': [
        'Run `report/build-report.mjs` when it is on disk, else `report/lite.mjs`.',
        'Load `report/extra.md` if present.',
        '| `refresh.yml` | `.github/dependabot.yml` (deleted) |',
        '- Never re-add `.github/dependabot.yml`.',
        '`.github/dependabot.yml` is gone and security updates are off.',
        'Handlers moved; see `report/missing.ts`.',
      ].join('\n') + '\n',
      'report/lite.mjs': '',
      '.github/workflows/ci.yml': '',
    };
    const f = check('broken-path-reference', files);
    expect(f.map((x) => x.line)).toEqual([6]);
  });
  it('skips placeholders, packages, generated and gitignored paths', () => {
    expect(
      check('broken-path-reference', {
        'CLAUDE.md': 'Use `path/to/file.ts`, `@types/node`, `react-dom/client`, `dist/index.js`, `tmp/out.log`, `.env`, `github.com/a/b.go`.\n',
        '.gitignore': 'tmp/\n',
      }),
    ).toEqual([]);
  });
});

describe('broken-path-reference (regressions from real repos)', () => {
  it('checks portable skill paths only inside folders the skill ships', () => {
    const files = { 'plugins/p/skills/s/SKILL.md': skill('name: s', 'Write `src/index.ts`, then run `scripts/fill.py` and `scripts/gone.py`.'), 'plugins/p/skills/s/scripts/fill.py': '' };
    expect(check('broken-path-reference', files).map((x) => x.message)).toEqual([expect.stringMatching(/scripts\/gone\.py/)]);
  });

  it('resolves dot-folder paths from nested files against the repo root', () => {
    const files = { '.github/workflows/ci.yml': '', '.claude/skills/ci/SKILL.md': skill(`name: ci\n${goodDesc}`, 'Edit `.github/workflows/ci.yml`.') };
    expect(check('broken-path-reference', files)).toEqual([]);
  });

  it('only reports paths that moved: top folder exists, path exists nowhere', () => {
    const files = {
      'src/api/routes.ts': '',
      'packages/web/src/lib/db.ts': '',
      'CLAUDE.md': [
        'Routes: `src/api/handlers.ts`.', // moved: src/ exists, file does not -> reported
        'DB helpers: `lib/db.ts`.', // tail of packages/web/src/lib/db.ts -> fine
        'Upstream: `crypto/sha/sha512.cc`.', // no crypto/ folder: another repo -> skipped
        'Range: `origin/main..HEAD`, version `Chrome/154.0.8037.0`, model `zai/glm-5.4`.',
        'Example: `scripts/rotate_pdf.py`. Template: `versions/vYYYY_MM_DD.py`, `nodes/YourService/`.',
      ].join('\n'),
    };
    expect(check('broken-path-reference', files).map((x) => x.message)).toEqual([expect.stringMatching(/src\/api\/handlers\.ts/)]);
  });

  it('still reports broken relative paths', () => {
    const files = { 'packages/a/x.ts': '', 'packages/b/y.ts': '', 'packages/a/CLAUDE.md': 'See `../b/missing.ts` and `./gone.sh`, but `../b/y.ts` is fine.\n' };
    expect(check('broken-path-reference', files).map((x) => x.message)).toEqual([expect.stringMatching(/\.\.\/b\/missing\.ts/), expect.stringMatching(/\.\/gone\.sh/)]);
  });

  it('skips sibling repos and files a portable skill tells the user to create', () => {
    const files = {
      '.claude/skills/notes/SKILL.md': skill(`name: notes\n${goodDesc}`, 'Compare with `../playwright-python/api/_generated.py`.'),
      'plugins/p/skills/s/SKILL.md': skill('name: s', 'Write the key to `./protect.key`.'),
    };
    expect(check('broken-path-reference', files)).toEqual([]);
  });

  it('skips paths in another package or repo, and other tools\' file names (next.js, zed)', () => {
    const files = {
      'docs/x.md': '',
      'crates/a/b.rs': '',
      'AGENTS.md': [
        'Read `docs/README.md` inside that installed package first.',
        'In the Turborepo source repository, it is in `crates/turborepo-cli/src/agent.rs`.',
        '- `.github/copilot-instructions.md`',
        'Handlers live in `crates/a/missing.rs`.',
      ].join('\n') + '\n',
    };
    expect(check('broken-path-reference', files).map((f) => f.line)).toEqual([4]);
  });

  it('suggests a file that moved within the same package (trigger.dev run-engine)', () => {
    const files = {
      'internal-packages/run-engine/AGENTS.md': '# Run engine\n\n- **RunLocker** (`src/locking.ts`): Redis locks\n- Queue in `src/run-queue/`\n',
      'internal-packages/run-engine/src/run-queue/index.ts': '',
      'internal-packages/run-engine/src/engine/locking.ts': '',
      'apps/webapp/app/locking.ts': '',
    };
    const f = check('broken-path-reference', files);
    expect(f.map((x) => x.message)).toEqual(['Path `src/locking.ts` does not exist. Did you mean `src/engine/locking.ts`?']);
    // Another locking.ts exists, so the guess is not safe to apply.
    expect(fixed('broken-path-reference', files, 'internal-packages/run-engine/AGENTS.md')).toContain('`src/locking.ts`');
  });

  it('skips paths shortened with ... (expo)', () => {
    const files = { 'packages/ui/AGENTS.md': 'Native code is in `android/.../UIModule.kt`.\n', 'packages/ui/android/src/main/UIModule.kt': '' };
    expect(check('broken-path-reference', files)).toEqual([]);
  });

  it('treats a code span across lines as code, not as a path in prose', () => {
    const files = { 'CLAUDE.md': '# X\n\nRun `src/gone/\nfile.ts` once.\n', 'src/a.ts': '' };
    expect(check('broken-path-reference', files)).toEqual([]);
  });

  it('skips a build folder in a surrounding checkout (node deps/v8)', () => {
    const files = {
      'deps/v8/.gitignore': '/out\n',
      'deps/v8/agents/skills/paths/SKILL.md': skill('name: paths\ndescription: Path rules. Use when running V8 binaries.', 'The build directory is one level up at `../out/`, as in `../out/x64.debug/d8`.\n'),
      'deps/v8/agents/skills/x/a.md': '',
    };
    expect(check('broken-path-reference', files)).toEqual([]);
  });
});
