import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { dbPath } from './config.js';

export function openDb(path = dbPath()) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL DEFAULT '',
      pw TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'aluno' CHECK (role IN ('aluno','professor','admin')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS logins (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS resets (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      expires INTEGER NOT NULL
    );
    -- starts/ends são hora local de Portugal: 'AAAA-MM-DDTHH:MM'
    CREATE TABLE IF NOT EXISTS classes (
      id INTEGER PRIMARY KEY,
      modality TEXT NOT NULL CHECK (modality IN ('pilates','pt')),
      format TEXT NOT NULL CHECK (format IN ('grupo','individual')),
      instructor_id INTEGER NOT NULL REFERENCES users(id),
      starts TEXT NOT NULL,
      ends TEXT NOT NULL,
      capacity INTEGER NOT NULL CHECK (capacity > 0),
      cancelled INTEGER NOT NULL DEFAULT 0,
      series TEXT,
      CHECK (format = 'grupo' OR capacity = 1)
    );
    CREATE INDEX IF NOT EXISTS classes_starts ON classes(starts);
    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY,
      class_id INTEGER NOT NULL REFERENCES classes(id),
      user_id INTEGER NOT NULL REFERENCES users(id),
      status TEXT NOT NULL CHECK (status IN ('pendente','confirmada','espera','cancelada','recusada')),
      attendance TEXT CHECK (attendance IN ('realizada','faltou')),
      attendance_by TEXT CHECK (attendance_by IN ('aluno','equipa')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_booking ON bookings(class_id, user_id)
      WHERE status IN ('pendente','confirmada','espera');
    CREATE INDEX IF NOT EXISTS bookings_user ON bookings(user_id);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT OR IGNORE INTO settings VALUES ('auto_confirm','1'), ('cancel_hours','12'), ('student_marks','0'),
      ('theme','leve'), ('address',''), ('phone',''), ('contact_email',''), ('legal_name',''), ('nif',''),
      ('require_pass','0'), ('no_show_charges','1');
    -- O que o estúdio vende. Preços em cêntimos; weekly vazio = sem limite por semana.
    CREATE TABLE IF NOT EXISTS plans (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('pack','mensal')),
      credits INTEGER,
      weekly INTEGER,
      days INTEGER,
      price INTEGER NOT NULL CHECK (price >= 0),
      modality TEXT NOT NULL DEFAULT '',
      format TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      CHECK ((kind = 'pack') = (credits IS NOT NULL AND days IS NOT NULL))
    );
    -- O que cada aluno tem. Guarda as condições do dia da compra; starts/ends são dias, ambos incluídos.
    CREATE TABLE IF NOT EXISTS passes (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      plan_id INTEGER NOT NULL REFERENCES plans(id),
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      credits INTEGER,
      weekly INTEGER,
      days INTEGER,
      price INTEGER NOT NULL,
      modality TEXT NOT NULL,
      format TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pedido','ativo','anulado')),
      starts TEXT,
      ends TEXT,
      paid_on TEXT,
      method TEXT,
      warned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CHECK (status = 'pedido' OR (starts IS NOT NULL AND ends IS NOT NULL))
    );
    CREATE INDEX IF NOT EXISTS passes_user ON passes(user_id);
    -- Aulas fixas de todas as semanas. id é o classes.series; next é o próximo dia a criar.
    CREATE TABLE IF NOT EXISTS weekly (
      id TEXT PRIMARY KEY,
      modality TEXT NOT NULL,
      format TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      instructor_id INTEGER NOT NULL REFERENCES users(id),
      capacity INTEGER NOT NULL,
      time TEXT NOT NULL,
      minutes INTEGER NOT NULL,
      next TEXT NOT NULL,
      ended INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS weekly_people (
      weekly_id TEXT NOT NULL REFERENCES weekly(id),
      user_id INTEGER NOT NULL REFERENCES users(id),
      PRIMARY KEY (weekly_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS classes_series ON classes(series);
  `);
  // Colunas acrescentadas depois da primeira versão: as bases de dados existentes são atualizadas aqui.
  const add = (table, column, def) => {
    if (!db.prepare('SELECT 1 x FROM pragma_table_info(?) WHERE name=?').get(table, column))
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
  };
  // O visual Leve entra uma só vez nas bases de dados que já existiam, também no lugar do Core da versão 9. Quem já tinha escolhido outra cor fica com ela.
  const visual = db.prepare(`SELECT value FROM settings WHERE key='visual'`).get()?.value;
  if (visual !== '10') {
    if (!visual) db.exec(`UPDATE settings SET value='leve' WHERE key='theme'`);
    db.exec(`UPDATE settings SET value='leve' WHERE key='theme' AND value='core';
      INSERT INTO settings VALUES ('visual','10') ON CONFLICT(key) DO UPDATE SET value='10'`);
  }
  add('users', 'bio', `TEXT NOT NULL DEFAULT ''`);
  add('users', 'reminders', 'INTEGER NOT NULL DEFAULT 1');
  add('users', 'privacy_at', 'TEXT');
  add('users', 'deleted', 'INTEGER NOT NULL DEFAULT 0');
  add('users', 'invited_at', 'TEXT');
  // Cliente ativo ou não, e a mensalidade que se renova: plano, preço combinado e desde quando.
  add('users', 'active', 'INTEGER NOT NULL DEFAULT 1');
  add('users', 'plan_id', 'INTEGER REFERENCES plans(id)');
  add('users', 'plan_price', 'INTEGER');
  add('users', 'plan_from', 'TEXT');
  add('users', 'goal', 'INTEGER');
  // people: número máximo de pessoas por aula. month: mês de uma mensalidade que se renova.
  for (const t of ['plans', 'passes']) { add(t, 'people', 'INTEGER'); add(t, 'rules', `TEXT NOT NULL DEFAULT ''`); }
  add('passes', 'month', 'TEXT');
  add('classes', 'title', `TEXT NOT NULL DEFAULT ''`);
  add('bookings', 'reminded', 'INTEGER NOT NULL DEFAULT 0');
  // '' por enviar, 'nao' não precisa, 'enviado' ou 'falhou'
  add('bookings', 'sms', `TEXT NOT NULL DEFAULT ''`);
  add('bookings', 'pass_id', 'INTEGER REFERENCES passes(id)');
  db.exec('CREATE INDEX IF NOT EXISTS bookings_pass ON bookings(pass_id)');
  return db;
}

export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
