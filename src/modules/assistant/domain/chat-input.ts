export type ChatSource = { id: string; title: string; content: string };
export type ChatTurn = { role: 'user' | 'assistant'; content: string };

/** Hard limits that keep the input near 2,500 tokens (chars / 3, the gateway's estimate for Bangla). */
export const MAX_SOURCES = 3;
export const MAX_HISTORY_TURNS = 6;
export const MAX_TURN_CHARS = 150;
export const MAX_STATUS_LINES = 5;
export const MAX_STATUS_LINE_CHARS = 160;
export const MAX_MESSAGE_CHARS = 1000;
export const MAX_SOURCE_CHARS = 800;
export const MAX_OUTPUT_TOKENS = 500;

/** Stops quoted text from forging a source mark or closing one of the input's own tags. */
export const quote = (s: string): string =>
  s
    .replace(/\[chunk:/gi, '[chunk ')
    .replace(/</g, '\uFF1C')
    .replace(/>/g, '\uFF1E');

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/**
 * The model's whole input. It can contain only what it is handed here: the status lines, the retrieved sources, the
 * filtered history and the message. There is no way to ask for a document by id. The status goes first so the fake
 * model and any citation scan meet `[chunk:status]` before text a user typed.
 */
export function buildChatInput(parts: {
  statusLines: string[];
  sources: ChatSource[];
  history: ChatTurn[];
  message: string;
}): string {
  const out: string[] = [];
  const status = parts.statusLines.slice(0, MAX_STATUS_LINES);
  if (status.length > 0)
    out.push(
      '<status>',
      '[chunk:status]',
      ...status.map((l) => quote(clip(l, MAX_STATUS_LINE_CHARS))),
      '</status>',
    );
  const sources = parts.sources.slice(0, MAX_SOURCES);
  if (sources.length > 0)
    out.push(
      '<sources>',
      ...sources.map((s) => `[chunk:${s.id}] ${quote(s.title)}\n${quote(clip(s.content, MAX_SOURCE_CHARS))}`),
      '</sources>',
    );
  const history = parts.history.slice(-MAX_HISTORY_TURNS);
  if (history.length > 0)
    out.push(
      '<history>',
      ...history.map(
        (h) => `${h.role}: ${quote(clip(h.content, MAX_TURN_CHARS)).replace(/\s*[\r\n]+\s*/g, ' ')}`,
      ),
      '</history>',
    );
  out.push('<question>', quote(clip(parts.message, MAX_MESSAGE_CHARS)), '</question>');
  return out.join('\n');
}
