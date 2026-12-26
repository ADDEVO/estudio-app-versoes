import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { updates, version } from '../src/versao.js';
import { adminPage } from '../src/views-equipa.js';

const s = { address: '', phone: '', contactEmail: '', legalName: '', nif: '', theme: 'verde', cancelHours: 12 };
const page = (u) => adminPage({ s, team: [], about: { version, updates: u } }).s;

test('versão: número e data válidos', () => {
  assert.ok(Number.isInteger(version.numero) && version.numero > 0);
  assert.match(version.data, /^\d{4}-\d{2}-\d{2}$/);
});
test('estado das atualizações: sem ficheiro, com ficheiro e avariado', () => {
  const f = join(mkdtempSync(join(tmpdir(), 'v-')), 'a.json');
  assert.equal(updates(''), null);
  assert.deepEqual(updates(f), {});
  writeFileSync(f, '{"estado":');
  assert.deepEqual(updates(f), {});
  writeFileSync(f, '{"estado":"atual","numero":3}');
  assert.equal(updates(f).numero, 3);
});
test('Definições mostram a versão e o que se passou com a atualização', () => {
  assert.match(page(null), new RegExp(`Versão ${version.numero}, de `));
  assert.doesNotMatch(page(null), /atualiza-se sozinha/);
  assert.match(page({ estado: 'atual', numero: 1, verificado: '2026-12-26T04:10' }), /26 de dezembro de 2026, às 04:10/);
  assert.doesNotMatch(page({ estado: 'atual', numero: 1 }), /Configurar a app/);
  assert.match(page({ estado: 'atual', numero: 1, configurar: true }), /Configurar a app/);
  assert.match(page({ estado: 'falhou', numero: 9 }), /versão 9 não arrancou/);
  assert.match(page({ estado: 'instalador', numero: 9, instalador: 'https://x.pt/i.zip' }), /href="https:\/\/x\.pt\/i\.zip"/);
});
