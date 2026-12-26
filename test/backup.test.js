import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { backup } from '../src/backup.js';
import { openDb } from '../src/db.js';
import { addDays } from '../src/time.js';

test('cópia diária: abre, não repete e apaga as antigas', () => {
  const dir = mkdtempSync(join(tmpdir(), 'copias-')), db = openDb(':memory:');
  db.prepare(`INSERT INTO users (name,email,pw) VALUES ('Ana','a@x.pt','x')`).run();
  for (let i = 0; i < 5; i++) assert.equal(backup(db, dir, 3, addDays('2026-12-30', i)), true);
  assert.equal(backup(db, dir, 3, '2027-01-03'), false);
  assert.deepEqual(readdirSync(dir), ['estudio-2027-01-01.db', 'estudio-2027-01-02.db', 'estudio-2027-01-03.db']);
  assert.equal(openDb(join(dir, 'estudio-2027-01-03.db')).prepare('SELECT name FROM users').get().name, 'Ana');
});

test('porta ocupada: termina com erro no registo em vez de ficar parada', async (t) => {
  const { createServer } = await import('node:net');
  const busy = createServer().listen(0, '127.0.0.1');
  await new Promise((r) => busy.once('listening', r));
  t.after(() => busy.close());
  const dir = mkdtempSync(join(tmpdir(), 'porta-'));
  const r = spawnSync(process.execPath, [new URL('../src/server.js', import.meta.url).pathname], {
    cwd: dir, timeout: 15000, env: { PATH: process.env.PATH, HOST: '127.0.0.1', PORT: String(busy.address().port), LOG_FILE: join(dir, 'a.log') },
  });
  assert.equal(r.status, 1);
  assert.match(readFileSync(join(dir, 'a.log'), 'utf8'), /não arrancou.*EADDRINUSE/);
});
