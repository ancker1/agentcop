import type { Finding } from './types.ts';

const WEIGHT = { error: 8, warn: 3, info: 1 };

/**
 * Context health from 0 to 100. Each finding costs points (error 8, warn 3, info 1) with diminishing
 * returns, so fixing anything always helps and the score never reaches zero. Repos with more agent
 * files get proportionally more room, so a large repo isn't punished just for being large.
 */
export function computeScore(findings: Finding[], fileCount = 1): number {
  const penalty = findings.reduce((s, f) => s + WEIGHT[f.severity], 0);
  const room = Math.min(200, 30 + 10 * Math.max(1, fileCount));
  return Math.round(100 * Math.exp(-penalty / room));
}

export function scoreColor(score: number): string {
  if (score >= 90) return 'brightgreen';
  if (score >= 75) return 'green';
  if (score >= 60) return 'yellow';
  if (score >= 40) return 'orange';
  return 'red';
}

export function badgeUrl(score: number): string {
  return `https://img.shields.io/badge/agentcop-${score}%2F100-${scoreColor(score)}`;
}

export function badgeMarkdown(score: number): string {
  return `[![agentcop](${badgeUrl(score)})](https://github.com/ancker1/agentcop)`;
}
