import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addHenToState,
  createBackup,
  createDefaultState,
  DEFAULT_HEN_NAMES,
  deleteEntryFromState,
  normalizeState,
  parseBackup,
  updateHenInState,
  upsertEntryInState,
} from '../public/local-model.js';
import { isValidHenId, ValidationError } from '../public/validation.js';

test('crée les trois poules avec des identifiants uniques', () => {
  const state = createDefaultState();
  assert.deepEqual(state.hens.map((hen) => hen.name), DEFAULT_HEN_NAMES);
  assert.equal(new Set(state.hens.map((hen) => hen.id)).size, 3);
  assert.ok(state.hens.every((hen) => isValidHenId(hen.id) && !hen.archived));
  assert.deepEqual(state.entries, []);
});

test('ajoute et remplace un relevé sans muter l’état précédent', () => {
  const initial = createDefaultState();
  const [wasabi, ginger] = initial.hens;
  const created = upsertEntryInState(initial, '2027-01-01', {
    [wasabi.id]: 2,
    [ginger.id]: 1,
  }, 1);

  assert.equal(created.result.created, true);
  assert.equal(created.result.entry.total, 4);
  assert.equal(initial.entries.length, 0);
  assert.equal(created.state.entries.length, 1);

  const updated = upsertEntryInState(created.state, '2027-01-01', {
    [wasabi.id]: 5,
    [ginger.id]: 0,
  }, 0);
  assert.equal(updated.result.created, false);
  assert.equal(updated.result.entry.total, 5);
  assert.deepEqual(updated.result.entry.counts, { [wasabi.id]: 5 });
  assert.equal(updated.state.entries.length, 1);
});

test('gère les poules sans changer les identifiants ni perdre les compteurs', () => {
  const initial = createDefaultState();
  const wasabi = initial.hens[0];
  const withEntry = upsertEntryInState(initial, '2027-01-01', { [wasabi.id]: 2 }, 0).state;
  const added = addHenToState(withEntry, '  Noisette  ');
  assert.equal(added.result.hen.name, 'Noisette');
  assert.throws(() => addHenToState(added.state, 'noisette'), ValidationError);

  const updated = updateHenInState(added.state, wasabi.id, {
    name: 'Wasabi II',
    archived: true,
  });
  assert.equal(updated.result.hen.id, wasabi.id);
  assert.equal(updated.result.hen.name, 'Wasabi II');
  assert.equal(updated.result.hen.archived, true);
  assert.equal(updated.state.entries[0].counts[wasabi.id], 2);
  assert.throws(() => updateHenInState(updated.state, wasabi.id, { name: 'Ginger' }), ValidationError);
});

test('supprime un relevé et signale son absence', () => {
  const initial = createDefaultState();
  const withEntry = upsertEntryInState(initial, '2027-01-01', {}, 2).state;
  const deleted = deleteEntryFromState(withEntry, '2027-01-01');
  assert.deepEqual(deleted.result, { deleted: true });
  assert.equal(deleted.state.entries.length, 0);
  assert.deepEqual(deleteEntryFromState(deleted.state, '2027-01-01').result, { deleted: false });
});

test('roundtrip une sauvegarde JSON version 2', () => {
  const initial = createDefaultState();
  const wasabi = initial.hens[0];
  const state = upsertEntryInState(initial, '2027-01-01', { [wasabi.id]: 3 }, 1).state;
  const backup = createBackup(state);
  const payload = JSON.parse(backup);

  assert.equal(payload.application, 'mes-oeufs');
  assert.equal(payload.version, 2);
  assert.equal(Object.hasOwn(payload.entries[0], 'total'), false);
  assert.deepEqual(parseBackup(backup), normalizeState(state));
});

test('migre une sauvegarde version 1 vers les œufs non attribués', () => {
  const state = parseBackup(JSON.stringify({
    version: 1,
    entries: [
      { date: '2026-12-31', count: 4 },
      { date: '2027-01-01', count: 0 },
    ],
  }));

  assert.deepEqual(state.hens.map((hen) => hen.name), DEFAULT_HEN_NAMES);
  assert.deepEqual(state.entries, [
    { date: '2026-12-31', counts: {}, unassigned: 4, total: 4 },
    { date: '2027-01-01', counts: {}, unassigned: 0, total: 0 },
  ]);
});

test('refuse les sauvegardes invalides ou incohérentes', () => {
  const state = createDefaultState();
  const wasabi = state.hens[0];
  const valid = {
    version: 2,
    hens: state.hens,
    entries: [{ date: '2027-01-01', counts: { [wasabi.id]: 2 }, unassigned: 1, total: 3 }],
  };

  assert.throws(() => parseBackup('{invalide'), ValidationError);
  assert.throws(() => parseBackup('{"version":99}'), ValidationError);
  assert.throws(() => parseBackup(JSON.stringify({
    ...valid,
    hens: [state.hens[0], { ...state.hens[1], name: wasabi.name }],
  })), ValidationError);
  assert.throws(() => parseBackup(JSON.stringify({
    ...valid,
    entries: [{ date: '2027-01-01', counts: { inconnu: 2 }, unassigned: 0, total: 2 }],
  })), ValidationError);
  assert.throws(() => parseBackup(JSON.stringify({
    ...valid,
    entries: [valid.entries[0], valid.entries[0]],
  })), ValidationError);
  assert.throws(() => parseBackup(JSON.stringify({
    ...valid,
    entries: [{ ...valid.entries[0], total: 99 }],
  })), ValidationError);
});
