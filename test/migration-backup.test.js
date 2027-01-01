import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EntryStore } from '../lib/store.js';

test('réutilise une sauvegarde version 1 strictement identique', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'mes-oeufs-migration-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, 'entries.json');
  const raw = `${JSON.stringify({
    version: 1,
    entries: [{ date: '2027-01-01', count: 3 }],
  }, null, 2)}\n`;
  await writeFile(filePath, raw, 'utf8');
  await writeFile(`${filePath}.v1-backup`, raw, 'utf8');

  const store = new EntryStore(filePath);
  await store.init();
  assert.equal(store.list()[0].total, 3);
  assert.equal(store.list()[0].unassigned, 3);
  assert.equal(JSON.parse(await readFile(filePath, 'utf8')).version, 2);
  assert.equal(await readFile(`${filePath}.v1-backup`, 'utf8'), raw);
});

test('annule la migration si la sauvegarde existante est différente', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'mes-oeufs-migration-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, 'entries.json');
  const raw = `${JSON.stringify({
    version: 1,
    entries: [{ date: '2027-01-01', count: 3 }],
  }, null, 2)}\n`;
  await writeFile(filePath, raw, 'utf8');
  await writeFile(`${filePath}.v1-backup`, 'sauvegarde partielle', 'utf8');

  const store = new EntryStore(filePath);
  await assert.rejects(store.init(), /Migration annulée/);
  assert.equal(await readFile(filePath, 'utf8'), raw);
  assert.equal(await readFile(`${filePath}.v1-backup`, 'utf8'), 'sauvegarde partielle');
});
