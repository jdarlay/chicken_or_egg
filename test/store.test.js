import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_HEN_NAMES, EntryStore } from '../lib/store.js';
import { ValidationError } from '../lib/validation.js';

async function temporaryDirectory(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'mes-oeufs-store-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('initialise les trois poules et persiste les relevés individuels', async (t) => {
  const directory = await temporaryDirectory(t);
  const filePath = path.join(directory, 'data', 'entries.json');
  const store = new EntryStore(filePath);
  await store.init();

  const hens = store.listHens();
  assert.deepEqual(hens.map((hen) => hen.name), DEFAULT_HEN_NAMES);
  assert.ok(hens.every((hen) => !hen.archived));
  assert.deepEqual(store.list(), []);
  const initialJson = JSON.parse(await readFile(filePath, 'utf8'));
  assert.equal(initialJson.version, 2);
  assert.equal(initialJson.hens.length, 3);

  const [wasabi, ginger] = hens;
  const created = await store.upsertEntry('2027-01-01', {
    [wasabi.id]: 2,
    [ginger.id]: 1,
  }, 1);
  assert.equal(created.created, true);
  assert.equal(created.entry.total, 4);
  await store.upsertEntry('2027-01-02', {}, 0);
  const updated = await store.upsertEntry('2027-01-01', { [wasabi.id]: 5 }, 0);
  assert.equal(updated.created, false);
  assert.equal(updated.entry.total, 5);
  assert.deepEqual(updated.entry.counts, { [wasabi.id]: 5 });

  const savedJson = JSON.parse(await readFile(filePath, 'utf8'));
  assert.equal(savedJson.version, 2);
  assert.equal(savedJson.hens.length, 3);
  assert.equal(savedJson.entries.length, 2);
  assert.equal(Object.hasOwn(savedJson.entries[0], 'total'), false);

  const reloaded = new EntryStore(filePath);
  await reloaded.init();
  assert.deepEqual(reloaded.getState(), store.getState());
  assert.deepEqual(await reloaded.deleteEntry('2027-01-01'), { deleted: true });
  assert.deepEqual(await reloaded.deleteEntry('2027-01-01'), { deleted: false });
  assert.equal(reloaded.list().length, 1);

  const afterDelete = new EntryStore(filePath);
  await afterDelete.init();
  assert.deepEqual(afterDelete.getState(), reloaded.getState());
});

test('ajoute, renomme, archive et réactive une poule sans perdre son historique', async (t) => {
  const directory = await temporaryDirectory(t);
  const filePath = path.join(directory, 'entries.json');
  const store = new EntryStore(filePath);
  await store.init();
  const wasabi = store.listHens()[0];
  await store.upsertEntry('2027-01-01', { [wasabi.id]: 2 }, 0);

  const added = await store.addHen('  Noisette  ');
  assert.equal(added.hen.name, 'Noisette');
  assert.equal(added.hen.archived, false);
  await assert.rejects(store.addHen('noisette'), ValidationError);

  const renamed = await store.updateHen(wasabi.id, {
    name: 'Wasabi II',
    archived: true,
  });
  assert.equal(renamed.hen.id, wasabi.id);
  assert.equal(renamed.hen.name, 'Wasabi II');
  assert.equal(renamed.hen.archived, true);
  assert.equal(store.list()[0].counts[wasabi.id], 2);
  await assert.rejects(store.updateHen(wasabi.id, { name: 'Ginger' }), ValidationError);
  await assert.rejects(store.updateHen('absente', { name: 'Test' }), ValidationError);

  const reactivated = await store.updateHen(wasabi.id, { archived: false });
  assert.equal(reactivated.hen.archived, false);
  const reloaded = new EntryStore(filePath);
  await reloaded.init();
  assert.deepEqual(reloaded.getState(), store.getState());
  assert.equal(reloaded.list()[0].counts[wasabi.id], 2);
});

test('sérialise les écritures concurrentes sans perdre de données', async (t) => {
  const directory = await temporaryDirectory(t);
  const filePath = path.join(directory, 'entries.json');
  const store = new EntryStore(filePath);
  await store.init();
  const hens = store.listHens();

  await Promise.all(Array.from({ length: 30 }, (_, index) => {
    const date = `2027-01-${String(index + 1).padStart(2, '0')}`;
    return store.upsertEntry(date, { [hens[index % 3].id]: index % 4 }, index % 2);
  }));
  await Promise.all(Array.from({ length: 5 }, (_, index) => store.addHen(`Poule ${index}`)));

  assert.equal(store.list().length, 30);
  assert.equal(store.listHens().length, 8);
  const reloaded = new EntryStore(filePath);
  await reloaded.init();
  assert.deepEqual(reloaded.getState(), store.getState());
});

test('refuse les compteurs et noms invalides sans modifier les données', async (t) => {
  const directory = await temporaryDirectory(t);
  const store = new EntryStore(path.join(directory, 'entries.json'));
  await store.init();
  const wasabi = store.listHens()[0];
  const before = store.getState();

  await assert.rejects(store.upsertEntry('2027-02-30', {}, 2), ValidationError);
  await assert.rejects(store.upsertEntry('2027-01-01', { [wasabi.id]: -1 }, 0), ValidationError);
  await assert.rejects(store.upsertEntry('2027-01-01', { [wasabi.id]: 1.5 }, 0), ValidationError);
  await assert.rejects(store.upsertEntry('2027-01-01', { inconnu: 1 }, 0), ValidationError);
  await assert.rejects(store.upsertEntry('2027-01-01', { [wasabi.id]: 100000 }, 1), ValidationError);
  await assert.rejects(store.upsertEntry('2027-01-01', {}, -1), ValidationError);
  await assert.rejects(store.deleteEntry('date-invalide'), ValidationError);
  await assert.rejects(store.addHen('  '), ValidationError);
  await assert.rejects(store.updateHen(wasabi.id, { archived: 'oui' }), ValidationError);
  assert.deepEqual(store.getState(), before);
});

test('migre un fichier version 1 vers les œufs non attribués avec sauvegarde', async (t) => {
  const directory = await temporaryDirectory(t);
  const filePath = path.join(directory, 'entries.json');
  const raw = `${JSON.stringify({
    version: 1,
    entries: [
      { date: '2026-12-31', count: 4 },
      { date: '2027-01-01', count: 0 },
    ],
  }, null, 2)}\n`;
  await writeFile(filePath, raw, 'utf8');

  const store = new EntryStore(filePath);
  await store.init();
  assert.deepEqual(store.listHens().map((hen) => hen.name), DEFAULT_HEN_NAMES);
  assert.deepEqual(store.list(), [
    { date: '2026-12-31', counts: {}, unassigned: 4, total: 4 },
    { date: '2027-01-01', counts: {}, unassigned: 0, total: 0 },
  ]);
  assert.equal(await readFile(`${filePath}.v1-backup`, 'utf8'), raw);
  const migrated = JSON.parse(await readFile(filePath, 'utf8'));
  assert.equal(migrated.version, 2);
  assert.equal(migrated.hens.length, 3);

  const reloaded = new EntryStore(filePath);
  await reloaded.init();
  assert.deepEqual(reloaded.getState(), store.getState());
});
