import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// TRU-01 by file, not by statement: a new write inside a file that already audits is for its own test to catch.
const files = ['src', 'seed'].flatMap((dir) =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.ts'))
    .map((f) => join(dir, f).replaceAll('\\', '/')),
);
const read = (f: string) => readFileSync(f, 'utf8');
const services = files.filter((f) => f.startsWith('src/modules/') && !f.endsWith('.test.ts'));
const audits = (f: string) => /audit\.append\(/.test(read(f));

it('every service that writes to the database also writes to the audit log, with these exceptions', () => {
  const writes = /\.(insert|update|delete)\(\s*[a-zA-Z]|\b(INSERT INTO|DELETE FROM)\b/;
  const silent = services.filter(
    (f) => writes.test(read(f).replace(/createHash\([^\n]*/g, '')) && !audits(f),
  );
  expect(silent.map((f) => f.replace('src/modules/', '')).sort()).toEqual([
    'assistant/application/caps.ts', // usage counters
    'assistant/application/practice.ts', // practice is private: no audit row by design (PRC-01)
    'assistant/application/purge.ts', // deletes expired chats and practice
    'assistant/infrastructure/conversation-repo.ts', // chat messages
    'identity/application/identity.ts', // session idle time
    'identity/application/mfa.ts', // GAP: setting up an authenticator on the website is not audited (TRU-01)
    'identity/infrastructure/auth.ts', // sign-in code sends
    'notify/application/notify.ts', // the email queue
  ]);
});

it('every audited action is named in an integration test', () => {
  const tests = files
    .filter((f) => f.endsWith('.int.test.ts'))
    .map(read)
    .join('\n');
  const call = /(?:action: |(?:log|audit|created)\((?:[^()']*, )|\? |: )'([a-z_]+\.[a-z_]+)'/g;
  const actions = new Set(
    services.filter(audits).flatMap((f) => [...read(f).matchAll(call)].map((m) => m[1]!)),
  );
  expect(actions.size).toBeGreaterThan(45); // the pattern still finds them
  // An action built from a template is invisible to the pattern, so each one is listed: verifier.int.test.ts.
  expect(services.flatMap((f) => read(f).match(/action: `[^`]*`/g) ?? [])).toEqual([
    'action: `document.${status}`',
  ]);
  const other = ['feedback.write', 'viva.ics']; // an AI purpose and a file name
  expect([...actions].filter((a) => !other.includes(a) && !tests.includes(`'${a}'`)).sort()).toEqual([]);
});
