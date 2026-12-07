import { proseLines } from '../parse.ts';
import { estimateTokens, stripInlineCode } from '../text.ts';
import type { Rule } from '../types.ts';

const CAPS_RE = /\b(IMPORTANT|CRITICAL|CRUCIAL|MUST|NEVER|ALWAYS|ABSOLUTELY|REQUIRED|MANDATORY|NOT|EXTREMELY|STRICTLY|ONLY|WARNING|NON-NEGOTIABLE)\b/g;

export const emphasisOveruse: Rule = {
  meta: {
    id: 'emphasis-overuse',
    category: 'style',
    severity: 'warn',
    description: 'Too many all-caps emphasis words (MUST, NEVER, IMPORTANT) in one file.',
    rationale:
      'Current models follow plain instructions closely. Anthropic notes that aggressive wording written for older models now makes them over-apply rules. And when everything is IMPORTANT, nothing stands out. Write rules in plain sentences and keep emphasis for the one or two that really matter. The limit grows with file length.',
    defaults: { max: 5, perTokens: 400 },
    example: 'You MUST ALWAYS run tests. NEVER skip linting. This is CRITICAL. IMPORTANT: do NOT...',
  },
  check({ project, report, options }) {
    const max = options['max'] as number;
    const per = options['perTokens'] as number;
    for (const f of project.files) {
      const counts = new Map<string, number>();
      let first: { line: number; column: number } | null = null;
      let total = 0;
      for (const { line, text } of proseLines(f)) {
        const stripped = stripInlineCode(text);
        CAPS_RE.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = CAPS_RE.exec(stripped))) {
          // Skip all-caps sentences and headings, which are not emphasis of single words.
          if (/^[^a-z]*$/.test(stripped) && stripped.replace(/[^A-Z]/g, '').length > 30) break;
          counts.set(m[1]!, (counts.get(m[1]!) ?? 0) + 1);
          total++;
          first ??= { line, column: m.index + 1 };
        }
      }
      const limit = Math.max(max, Math.floor(estimateTokens(f.body) / per));
      if (total > limit && first) {
        const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([w, n]) => `${w} ×${n}`).join(', ');
        report({ file: f.path, ...first, message: `${total} all-caps emphasis words (${top}); limit for this file is ${limit}. Shouting makes models over-apply rules and hides the ones that matter. Write plain sentences and keep caps for one or two rules.` });
      }
    }
  },
};

const VAGUE: [RegExp, string][] = [
  [/\bfollow(?:ing)? (?:the |all )?(?:best practices|industry standards|conventions)\b/i, 'Name the practices, e.g. which patterns, which lint rules.'],
  [/\bwrite (?:clean|good|nice|high[- ]quality|quality|proper|readable) code\b/i, 'Say what clean means here: naming, file size, patterns to use or avoid.'],
  [/\bkeep (?:the )?code (?:clean|tidy|nice|simple)\b/i, 'Say what to do or avoid concretely.'],
  [/\bbe careful\b/i, 'Say what to check, or what not to do.'],
  [/\buse (?:your )?(?:common sense|best judge?ment|good judge?ment)\b/i, 'Spell out the judgement you expect.'],
  [/\b(?:as|when|where) appropriate\b/i, 'Say when.'],
  [/\bmake sure (?:it|everything|the code) works\b/i, 'Name the command that proves it works, e.g. `npm test`.'],
  [/\b(?:properly|correctly) (?:handle|format|structure|test)\b/i, 'Say what proper looks like.'],
];

export const vagueInstruction: Rule = {
  meta: {
    id: 'vague-instruction',
    category: 'style',
    severity: 'info',
    description: 'Phrases like "follow best practices" or "be careful" that give the agent nothing to act on.',
    rationale:
      'The agent already tries to write good code. A line only helps if it says something the agent would not do by default: a command to run, a pattern to use, a mistake that keeps happening. Replace vague lines with specifics, or delete them to save tokens.',
    example: 'Follow best practices and write clean code. Be careful with the database.',
  },
  check({ project, report }) {
    for (const f of project.files) {
      for (const { line, text } of proseLines(f)) {
        const stripped = stripInlineCode(text);
        for (const [re, hint] of VAGUE) {
          const m = re.exec(stripped);
          if (m) report({ file: f.path, line, column: m.index + 1, message: `"${m[0]}" gives the agent nothing to act on. ${hint}` });
        }
      }
    }
  },
};
