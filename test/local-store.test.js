import test from 'node:test';
import assert from 'node:assert/strict';
import { ValidationError } from '../public/validation.js';

class FakeIndexedDB {
  constructor() {
    this.databases = new Map();
  }

  open(name) {
    const request = { result: null };
    queueMicrotask(() => {
      let database = this.databases.get(name);
      const isNew = !database;
      if (isNew) {
        database = new FakeDatabase();
        this.databases.set(name, database);
      }
      request.result = database;
      if (isNew) {
        request.onupgradeneeded?.();
      }
      request.onsuccess?.();
    });
    return request;
  }
}

class FakeDatabase {
  constructor() {
    this.stores = new Map();
    this.objectStoreNames = { contains: (name) => this.stores.has(name) };
  }

  createObjectStore(name, options) {
    this.stores.set(name, { keyPath: options.keyPath, records: new Map(), puts: 0 });
  }

  transaction(name) {
    return new FakeTransaction(this.stores.get(name));
  }

  close() {}
}

class FakeTransaction {
  constructor(store) {
    this.store = store;
    this.aborted = false;
    this.completed = false;
  }

  objectStore() {
    return {
      get: (key) => {
        const request = { result: undefined };
        queueMicrotask(() => {
          if (this.aborted) {
            return;
          }
          request.result = structuredClone(this.store.records.get(key));
          request.onsuccess?.();
          this.finish();
        });
        return request;
      },
      put: (record) => {
        if (this.aborted) {
          throw new Error('Transaction abandonnée');
        }
        this.store.records.set(record[this.store.keyPath], structuredClone(record));
        this.store.puts += 1;
      },
    };
  }

  finish() {
    queueMicrotask(() => {
      if (!this.aborted && !this.completed) {
        this.completed = true;
        this.oncomplete?.();
      }
    });
  }

  abort() {
    if (this.aborted || this.completed) {
      return;
    }
    this.aborted = true;
    queueMicrotask(() => this.onabort?.());
  }
}

async function setupStore(t, query) {
  const previousIndexedDB = globalThis.indexedDB;
  const fake = new FakeIndexedDB();
  globalThis.indexedDB = fake;
  t.after(() => {
    if (previousIndexedDB === undefined) {
      delete globalThis.indexedDB;
    } else {
      globalThis.indexedDB = previousIndexedDB;
    }
  });
  const store = await import(`../public/local-store.js?${query}`);
  return { store, fake };
}

function localStore(fake) {
  return fake.databases.get('mes-oeufs-local').stores.get('state');
}

function localRecord(fake) {
  return localStore(fake).records.get('current');
}

test('exécute le cycle IndexedDB avec révisions et lectures seules', async (t) => {
  const { store, fake } = await setupStore(t, 'cycle-with-revisions');
  const [firstLoad, secondLoad] = await Promise.all([store.loadState(), store.loadState()]);
  assert.deepEqual(firstLoad.hens.map((hen) => hen.name), ['Wasabi', 'Ginger', 'Daysi']);
  assert.deepEqual(secondLoad, firstLoad);
  assert.equal(firstLoad.revision, 0);

  const [wasabi, ginger] = firstLoad.hens;
  const saved = await store.saveEntry('2027-01-01', {
    [wasabi.id]: 2,
    [ginger.id]: 1,
  }, 1, firstLoad.revision);
  assert.equal(saved.entry.total, 4);
  assert.equal(saved.created, true);
  assert.equal(saved.revision, 1);
  assert.equal(saved.state.revision, 1);

  const added = await store.addHen('Noisette', saved.revision);
  const updatedHen = await store.updateHen(wasabi.id, {
    name: 'Wasabi II',
    archived: true,
  }, added.revision);
  const updated = await store.loadState();
  assert.equal(updated.revision, updatedHen.revision);
  assert.equal(updated.hens[0].name, 'Wasabi II');
  assert.equal(updated.hens[0].archived, true);
  assert.equal(updated.entries[0].counts[wasabi.id], 2);
  assert.equal(updated.hens.length, 4);

  const putsBeforeReads = localStore(fake).puts;
  const readAgain = await store.loadState();
  const backup = store.createBackup(readAgain);
  assert.equal(localStore(fake).puts, putsBeforeReads);

  const replaced = await store.replaceState(store.parseBackup(backup), updated.revision);
  assert.equal(replaced.revision, updated.revision + 1);
  assert.deepEqual(replaced.hens, updated.hens);
  assert.deepEqual(replaced.entries, updated.entries);

  await assert.rejects(
    store.saveEntry('2027-01-02', { 'poule-inconnue': 3 }, 0, replaced.revision),
    ValidationError,
  );
  const afterFailure = await store.loadState();
  assert.equal(afterFailure.revision, replaced.revision);
  assert.equal(afterFailure.entries.length, 1);
  assert.equal(afterFailure.entries[0].total, 4);

  const deleted = await store.deleteEntry('2027-01-01', afterFailure.revision);
  assert.equal(deleted.deleted, true);
  assert.equal(deleted.state.revision, afterFailure.revision + 1);
  assert.equal((await store.loadState()).entries.length, 0);
});

test('refuse les écritures et imports basés sur une révision obsolète', async (t) => {
  const { store } = await setupStore(t, 'revision-conflicts');
  const initial = await store.loadState();
  const wasabi = initial.hens[0];
  const saved = await store.saveEntry('2027-01-01', { [wasabi.id]: 1 }, 0, initial.revision);

  await assert.rejects(
    store.saveEntry('2027-01-01', { [wasabi.id]: 9 }, 0, initial.revision),
    (error) => error.name === 'RevisionError' && error.revision === saved.revision,
  );
  const latest = await store.loadState();
  assert.equal(latest.entries[0].total, 1);
  assert.equal(latest.revision, saved.revision);

  const imported = store.parseBackup(store.createBackup(latest));
  await assert.rejects(
    store.replaceState(imported, initial.revision),
    (error) => error.name === 'RevisionError' && error.revision === saved.revision,
  );
  assert.equal((await store.loadState()).entries[0].total, 1);
});

test('répare un enregistrement corrompu avec un import à la bonne révision', async (t) => {
  const { store, fake } = await setupStore(t, 'corrupt-recovery');
  const initial = await store.loadState();
  const wasabi = initial.hens[0];
  const saved = await store.saveEntry('2027-01-01', { [wasabi.id]: 3 }, 1, initial.revision);
  const validBackup = store.createBackup(saved.state);

  localRecord(fake).hens = null;
  await assert.rejects(
    store.loadState(),
    (error) => error.revision === saved.revision && /illisible/.test(error.message),
  );

  const recovered = await store.replaceState(store.parseBackup(validBackup), saved.revision);
  assert.equal(recovered.revision, saved.revision + 1);
  assert.equal(recovered.entries[0].total, 4);
  assert.equal((await store.loadState()).entries[0].total, 4);
});

test('signale l’absence d’IndexedDB', async (t) => {
  const previousIndexedDB = globalThis.indexedDB;
  delete globalThis.indexedDB;
  t.after(() => {
    if (previousIndexedDB !== undefined) {
      globalThis.indexedDB = previousIndexedDB;
    }
  });

  const store = await import('../public/local-store.js?without-indexeddb-test');
  await assert.rejects(store.loadState(), /IndexedDB n’est pas disponible/);
});
