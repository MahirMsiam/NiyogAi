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

export function createLogger(destination?: DestinationStream): Logger {
  return pino(
    {
      level: 'info',
      redact: { paths: REDACT_PATHS, censor: '[Redacted]' },
      mixin: () => (hasContext() ? { correlationId: getCorrelationId() } : {}),
      base: undefined,
    },
    destination,
  );
}

export const logger = createLogger();
