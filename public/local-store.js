import {
  addHenToState,
  createDefaultState,
  deleteEntryFromState,
  normalizeState,
  updateHenInState,
  upsertEntryInState,
} from './local-model.js';

export { createBackup, parseBackup } from './local-model.js';

const DATABASE_NAME = 'mes-oeufs-local';
const DATABASE_VERSION = 1;
const STORE_NAME = 'state';
const CURRENT_KEY = 'current';

let databasePromise;
let activeDatabase;

export class RevisionError extends Error {
  constructor(revision) {
    super('Les données ont été modifiées dans un autre onglet.');
    this.name = 'RevisionError';
    this.revision = revision;
  }
}

function invalidateDatabase(database) {
  if (activeDatabase === database) {
    activeDatabase = null;
    databasePromise = null;
  }
}

function openDatabase() {
  if (!globalThis.indexedDB) {
    throw new Error('IndexedDB n’est pas disponible dans ce navigateur.');
  }
  if (databasePromise) {
    return databasePromise;
  }

  databasePromise = new Promise((resolve, reject) => {
    let settled = false;
    const fail = (error) => {
      if (settled) {
        return;
      }
      settled = true;
      databasePromise = null;
      reject(error);
    };
    const request = globalThis.indexedDB.open(DATABASE_NAME, DATABASE_VERSION);

    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };
    request.onblocked = () => {
      fail(new Error('L’ouverture du stockage est bloquée. Fermez les autres onglets de l’application puis réessayez.'));
    };
    request.onerror = () => {
      fail(request.error || new Error('Impossible d’ouvrir le stockage local.'));
    };
    request.onsuccess = () => {
      const database = request.result;
      if (settled) {
        database.close();
        return;
      }
      settled = true;
      activeDatabase = database;
      database.onversionchange = () => {
        database.close();
        invalidateDatabase(database);
      };
      database.onclose = () => invalidateDatabase(database);
      resolve(database);
    };
  });
  return databasePromise;
}

function revisionOf(record) {
  return Number.isInteger(record?.revision) && record.revision >= 0
    ? record.revision
    : 0;
}

function recordToState(record) {
  const revision = revisionOf(record);
  try {
    if (record?.version !== 2) {
      throw new Error('format non reconnu');
    }
    return {
      ...normalizeState({ hens: record.hens, entries: record.entries }),
      revision,
    };
  } catch (cause) {
    const error = new Error(`Le stockage local est illisible : ${cause.message}`);
    error.revision = revision;
    error.cause = cause;
    throw error;
  }
}

function stateToRecord(state, revision) {
  const normalized = normalizeState(state);
  return {
    key: CURRENT_KEY,
    version: 2,
    revision,
    hens: normalized.hens,
    entries: normalized.entries.map((entry) => ({
      date: entry.date,
      counts: entry.counts,
      unassigned: entry.unassigned,
    })),
  };
}

async function readRecord() {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readonly');
    const request = transaction.objectStore(STORE_NAME).get(CURRENT_KEY);
    let record;
    let failure = null;

    request.onsuccess = () => {
      record = request.result;
    };
    request.onerror = () => {
      failure = request.error;
    };
    transaction.oncomplete = () => resolve(record);
    transaction.onerror = () => {
      if (!failure) {
        failure = transaction.error;
      }
    };
    transaction.onabort = () => {
      reject(failure || transaction.error || new Error('La lecture locale a été interrompue.'));
    };
  });
}

async function initializeState() {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.get(CURRENT_KEY);
    let result;
    let failure = null;

    request.onsuccess = () => {
      try {
        if (request.result) {
          result = recordToState(request.result);
          return;
        }
        const state = createDefaultState();
        store.put(stateToRecord(state, 0));
        result = { ...state, revision: 0 };
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };
    request.onerror = () => {
      failure = request.error;
      transaction.abort();
    };
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => {
      if (!failure) {
        failure = transaction.error;
      }
    };
    transaction.onabort = () => {
      reject(failure || transaction.error || new Error('L’initialisation locale a été interrompue.'));
    };
  });
}

export async function loadState() {
  const record = await readRecord();
  return record ? recordToState(record) : initializeState();
}

async function mutateState(mutator, expectedRevision, { readCurrent = true } = {}) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.get(CURRENT_KEY);
    let outcome;
    let failure = null;

    request.onsuccess = () => {
      try {
        const latestRevision = revisionOf(request.result);
        if (!Number.isInteger(expectedRevision) || expectedRevision !== latestRevision) {
          throw new RevisionError(latestRevision);
        }

        const current = readCurrent
          ? (request.result ? recordToState(request.result) : createDefaultState())
          : null;
        outcome = mutator(current);
        const nextState = normalizeState(outcome.state);
        const revision = latestRevision + 1;
        store.put(stateToRecord(nextState, revision));
        outcome.state = nextState;
        outcome.revision = revision;
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };
    request.onerror = () => {
      failure = request.error;
      transaction.abort();
    };
    transaction.oncomplete = () => {
      resolve({
        result: outcome.result,
        state: { ...outcome.state, revision: outcome.revision },
        revision: outcome.revision,
      });
    };
    transaction.onerror = () => {
      if (!failure) {
        failure = transaction.error;
      }
    };
    transaction.onabort = () => {
      reject(failure || transaction.error || new Error('L’écriture locale a été interrompue.'));
    };
  });
}

export async function saveEntry(date, counts, unassigned, expectedRevision) {
  const { result, state, revision } = await mutateState(
    (current) => upsertEntryInState(current, date, counts, unassigned),
    expectedRevision,
  );
  return { ...result, state, revision };
}

export async function deleteEntry(date, expectedRevision) {
  const { result, state, revision } = await mutateState(
    (current) => deleteEntryFromState(current, date),
    expectedRevision,
  );
  return { ...result, state, revision };
}

export async function addHen(name, expectedRevision) {
  const { result, state, revision } = await mutateState(
    (current) => addHenToState(current, name),
    expectedRevision,
  );
  return { ...result, state, revision };
}

export async function updateHen(id, changes, expectedRevision) {
  const { result, state, revision } = await mutateState(
    (current) => updateHenInState(current, id, changes),
    expectedRevision,
  );
  return { ...result, state, revision };
}

export async function replaceState(imported, expectedRevision) {
  const normalized = normalizeState(imported);
  const { state, revision } = await mutateState(
    () => ({ state: normalized, result: null }),
    expectedRevision,
    { readCurrent: false },
  );
  return { ...state, revision };
}
