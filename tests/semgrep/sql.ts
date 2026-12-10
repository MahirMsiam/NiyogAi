// Fixtures for niyog-string-built-sql. Run: semgrep --test --config .semgrep.yml tests/semgrep
declare const db: { query(q: string, p?: unknown[]): unknown; execute(q: string): unknown };
declare const sql: { raw(q: string): unknown };
declare const id: string;

// ruleid: niyog-string-built-sql
db.query(`SELECT * FROM users WHERE id = ${id}`);
// ruleid: niyog-string-built-sql
db.query('SELECT * FROM users WHERE id = ' + id);
// ruleid: niyog-string-built-sql
db.execute(`DELETE FROM users WHERE id = ${id}`);
// ruleid: niyog-string-built-sql
sql.raw(`SELECT ${id}`);

// ok: niyog-string-built-sql
db.query('SELECT * FROM users WHERE id = $1', [id]);
