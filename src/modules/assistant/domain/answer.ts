/** Web addresses, scheme links and email addresses, which the assistant never writes (the prompt says so; this enforces it). */
const LINKISH = [
  /\b(?:https?|ftp|mailto|javascript|data|file):\S*/gi,
  /\bwww\.\S+/gi,
  /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g,
  /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net|io|co|info|bd|gov|edu|app|dev|xyz)\b\S*/gi,
];

export function stripUrls(answer: string): string {
  return LINKISH.reduce((s, re) => s.replace(re, ''), answer)
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/**
 * Keeps only citations the code handed to the model: a retrieved chunk id, or `status` when a status block was
 * given. Duplicates go too. An empty result means the answer has no grounds (A3).
 */
export function validCitations(used: string[], allowed: ReadonlySet<string>): string[] {
  return [...new Set(used.filter((id) => allowed.has(id)))];
}
