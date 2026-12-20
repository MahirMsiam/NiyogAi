export const normaliseName = (s: string) =>
  s
    .normalize('NFC')
    .replace(/[\u200C\u200D]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

export function namesMatch(typed: string, onFile: string): boolean {
  const a = normaliseName(typed);
  return a !== '' && a === normaliseName(onFile);
}
