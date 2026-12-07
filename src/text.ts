/** Rough token estimate: about four characters per token for English prose and code. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function formatTokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

/** Edit distance where swapping two adjacent characters counts as one edit (a common typo). */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
    }
  }
  return d[a.length]![b.length]!;
}

/** The closest candidate within a small edit distance, comparing case- and separator-insensitively. */
export function closest(word: string, candidates: readonly string[]): string | undefined {
  const norm = (s: string) => s.toLowerCase().replace(/[-_\s]/g, '');
  const w = norm(word);
  let best: string | undefined;
  let bestD = Infinity;
  for (const c of candidates) {
    const d = editDistance(w, norm(c));
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  const limit = Math.max(1, Math.floor(w.length / 4));
  return bestD <= limit ? best : undefined;
}

export interface Span {
  start: number;
  end: number;
  content: string;
}

/** Inline code spans in one line of markdown (single or multiple backticks). */
export function inlineCodeSpans(line: string): Span[] {
  const spans: Span[] = [];
  const re = /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    spans.push({ start: m.index, end: m.index + m[0].length, content: m[2]!.trim() });
  }
  return spans;
}

/** Replace inline code spans with spaces so columns stay the same. */
export function stripInlineCode(line: string): string {
  let out = line;
  for (const s of inlineCodeSpans(line)) {
    out = out.slice(0, s.start) + ' '.repeat(s.end - s.start) + out.slice(s.end);
  }
  return out;
}

const STOP = new Set(
  'a an and are as at be by can do for from has have how i if in into is it its of on or that the their them then this to use used uses using via was when whenever which while will with you your user users skill skills agent agents file files any all also should would'.split(
    ' ',
  ),
);

/** Content words of a text, lowercased, stopwords removed, light stemming. */
export function contentWords(text: string): Set<string> {
  const words = text.toLowerCase().match(/[a-z][a-z0-9+#.-]*[a-z0-9+#]|[a-z]/g) ?? [];
  const out = new Set<string>();
  for (const w of words) {
    if (STOP.has(w) || w.length < 3) continue;
    out.add(w.replace(/(ing|ed|es|s)$/, ''));
  }
  return out;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

export function plural(n: number, word: string, pluralWord = `${word}s`): string {
  return `${n} ${n === 1 ? word : pluralWord}`;
}
