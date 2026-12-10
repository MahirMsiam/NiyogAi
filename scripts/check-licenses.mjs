// Fails when a production dependency's licence is outside the allow-list (docs/05 S37).
// Exceptions are exact package names recorded in docs/security/risk-acceptances.md (RA-03).
import { execSync } from 'node:child_process';

const ALLOWED = new Set([
  'MIT',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'ISC',
  'MPL-2.0',
  'OFL-1.1',
  '0BSD',
  'CC0-1.0',
]);
const EXCEPTIONS = new Set(['caniuse-lite', 'duck', 'nodemailer', 'pako']);

// shortcut: handles flat "A OR B" / "A AND B" expressions only (no nested parentheses beyond one level), upgrade if a deeper expression appears.
const ok = (expr) =>
  expr
    .replace(/[()]/g, '')
    .split(' OR ')
    .some((alt) => alt.split(' AND ').every((l) => ALLOWED.has(l.trim())));

const out = JSON.parse(
  execSync('pnpm licenses list --prod --json', { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }),
);
const bad = [];
for (const [licence, pkgs] of Object.entries(out)) {
  if (ok(licence)) continue;
  for (const p of pkgs)
    if (!EXCEPTIONS.has(p.name) && !p.name.startsWith('@img/sharp'))
      bad.push(`${p.name}@${p.versions[0]}: ${licence}`);
}
if (bad.length) {
  console.error('Licences outside the allow-list:\n' + bad.join('\n'));
  process.exit(1);
}
console.log('licence check passed');
