import pino, { type DestinationStream, type Logger } from 'pino';
import { getCorrelationId, hasContext } from './request-context';

const REDACT_PATHS = [
  '*.email',
  '*.phone',
  '*.name',
  '*.fullName',
  '*.cvText',
  '*.answerText',
  '*.transcript',
  '*.content',
  '*.answer',
  '*.query',
  '*.otp',
  '*.code',
  '*.apiKey',
  '*.password',
  'req.headers.authorization',
  'req.headers.cookie',
  '*.*.email',
  '*.*.phone',
  '*.*.cvText',
];

/**
 * Database errors carry the query's values (names, phones, CV bytes) in `message`, `stack`,
 * `params` and `detail`, so only these fields are kept, with the values cut off.
 */
function safeError(e: unknown): unknown {
  if (!(e instanceof Error)) return e;
  const { code } = e as Error & { code?: unknown };
  const message = e.message.split('\nparams:')[0]!;
  // The stack repeats the whole message, so keep only the frames that follow it.
  const at = e.stack?.indexOf(e.message) ?? -1;
  const frames = at < 0 ? '' : e.stack!.slice(at + e.message.length);
  return {
    type: e.name,
    message,
    stack: `${e.name}: ${message}${frames}`,
    code,
    ...(e.cause === undefined ? {} : { cause: safeError(e.cause) }),
  };
}

export function createLogger(destination?: DestinationStream): Logger {
  return pino(
    {
      level: 'info',
      serializers: { err: safeError },
      redact: { paths: REDACT_PATHS, censor: '[Redacted]' },
      mixin: () => (hasContext() ? { correlationId: getCorrelationId() } : {}),
      base: undefined,
    },
    destination,
  );
}

export const logger = createLogger();
