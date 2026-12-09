// Verifies the custom Semgrep rules fire exactly where fixtures say (`// ruleid: x` fires on the NEXT line, `// ok: x` must not).
// `semgrep --test` cannot pair a root-level config with a fixtures folder, so we compare scan output ourselves.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';

const DIR = 'tests/semgrep';
const out = JSON.parse(
  execFileSync(
    'semgrep',
    ['scan', '--metrics', 'off', '--quiet', '--json', '--config', '.semgrep.yml', DIR],
    {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    },
  ),
);
const found = new Set(
  out.results.map((r) => `${r.path.replaceAll('\\', '/')}:${r.start.line}:${r.check_id.split('.').pop()}`),
);

let bad = 0;
for (const f of readdirSync(DIR)) {
  readFileSync(`${DIR}/${f}`, 'utf8')
    .split('\n')
    .forEach((line, i) => {
      const m = /(ruleid|ok):\s*(\S+)/.exec(line);
      if (!m) return;
      const fired = found.has(`${DIR}/${f}:${i + 2}:${m[2]}`);
      if ((m[1] === 'ruleid') !== fired) {
        bad++;
        console.error(`MISMATCH ${m[1]} ${m[2]} at ${DIR}/${f}:${i + 2} (fired: ${fired})`);
      }
    });
}
if (out.errors.length) console.error(`semgrep reported ${out.errors.length} error(s)`);
if (bad || out.errors.length) process.exit(1);
console.log('semgrep fixtures OK');
