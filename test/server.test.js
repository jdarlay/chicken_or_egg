import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.js';

let directory;
let server;
let baseUrl;

before(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'mes-oeufs-server-'));
  const app = await createApp({ dataFile: path.join(directory, 'entries.json') });
  server = app.server;
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server?.listening) {
    await new Promise((resolve) => server.close(resolve));
  }
  await rm(directory, { recursive: true, force: true });
});

function jsonOptions(method, body) {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

test('sert la santé, le site et ses ressources sans exposer les données', async () => {
  const health = await fetch(`${baseUrl}/api/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: 'ok' });

  const index = await fetch(`${baseUrl}/`);
  assert.equal(index.status, 200);
  assert.match(index.headers.get('content-type'), /text\/html/);
  const html = await index.text();
  assert.match(html, /<html lang="fr">/);
  assert.match(html, /id="tab-hens"/);
  assert.equal(index.headers.get('x-content-type-options'), 'nosniff');

  for (const resource of [
    '/app.js',
    '/stats.js',
    '/csv.js',
    '/validation.js',
    '/local-model.js',
    '/local-store.js',
  ]) {
    const response = await fetch(`${baseUrl}${resource}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/javascript/);
  }

  assert.equal((await fetch(`${baseUrl}/data/entries.json`)).status, 404);
  assert.equal((await fetch(`${baseUrl}/introuvable`)).status, 404);
});

test('expose la gestion des poules et le cycle API des relevés individuels', async (t) => {
  let hens;
  let addedHen;

  await t.test('initialise Wasabi, Ginger et Daysi', async () => {
    const response = await fetch(`${baseUrl}/api/state`);
    assert.equal(response.status, 200);
    const state = await response.json();
    hens = state.hens;
    assert.deepEqual(hens.map((hen) => hen.name), ['Wasabi', 'Ginger', 'Daysi']);
    assert.deepEqual(state.entries, []);
  });

  await t.test('refuse les dates, compteurs et JSON invalides', async () => {
    const badDate = await fetch(`${baseUrl}/api/entries/2027-02-30`, jsonOptions('PUT', {
      counts: {}, unassigned: 2,
    }));
    assert.equal(badDate.status, 400);
    const badCount = await fetch(`${baseUrl}/api/entries/2027-01-01`, jsonOptions('PUT', {
      counts: { [hens[0].id]: -2 }, unassigned: 0,
    }));
    assert.equal(badCount.status, 400);
    const unknownHen = await fetch(`${baseUrl}/api/entries/2027-01-01`, jsonOptions('PUT', {
      counts: { inconnu: 2 }, unassigned: 0,
    }));
    assert.equal(unknownHen.status, 400);
    const badJson = await fetch(`${baseUrl}/api/entries/2027-01-01`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalide',
    });
    assert.equal(badJson.status, 400);
  });

  await t.test('ajoute, renomme et archive une poule', async () => {
    const created = await fetch(`${baseUrl}/api/hens`, jsonOptions('POST', { name: 'Noisette' }));
    assert.equal(created.status, 201);
    addedHen = (await created.json()).hen;
    assert.equal(addedHen.name, 'Noisette');

    const duplicate = await fetch(`${baseUrl}/api/hens`, jsonOptions('POST', { name: 'noisette' }));
    assert.equal(duplicate.status, 400);
    const renamed = await fetch(`${baseUrl}/api/hens/${addedHen.id}`, jsonOptions('PATCH', {
      name: 'Noisette II',
    }));
    assert.equal(renamed.status, 200);
    assert.equal((await renamed.json()).hen.name, 'Noisette II');
    const archived = await fetch(`${baseUrl}/api/hens/${addedHen.id}`, jsonOptions('PATCH', {
      archived: true,
    }));
    assert.equal(archived.status, 200);
    addedHen = (await archived.json()).hen;
    assert.equal(addedHen.archived, true);
  });

  await t.test('crée un relevé avec total calculé puis conserve les IDs au renommage', async () => {
    const created = await fetch(`${baseUrl}/api/entries/2027-01-01`, jsonOptions('PUT', {
      counts: {
        [hens[0].id]: 2,
        [hens[1].id]: 1,
        [addedHen.id]: 3,
      },
      unassigned: 1,
    }));
    assert.equal(created.status, 201);
    const createdBody = await created.json();
    assert.equal(createdBody.created, true);
    assert.equal(createdBody.entry.total, 7);

    const renamed = await fetch(`${baseUrl}/api/hens/${hens[0].id}`, jsonOptions('PATCH', {
      name: 'Wasabi II',
    }));
    assert.equal(renamed.status, 200);
    const state = await (await fetch(`${baseUrl}/api/state`)).json();
    assert.equal(state.hens[0].name, 'Wasabi II');
    assert.equal(state.entries[0].counts[hens[0].id], 2);
    assert.equal(state.entries[0].total, 7);
  });

  await t.test('remplace un relevé sans doublon puis le supprime', async () => {
    const updated = await fetch(`${baseUrl}/api/entries/2027-01-01`, jsonOptions('PUT', {
      counts: { [hens[0].id]: 5 }, unassigned: 0,
    }));
    assert.equal(updated.status, 200);
    const updatedBody = await updated.json();
    assert.equal(updatedBody.created, false);
    assert.equal(updatedBody.entry.total, 5);
    assert.deepEqual(updatedBody.entry.counts, { [hens[0].id]: 5 });

    const list = await (await fetch(`${baseUrl}/api/entries`)).json();
    assert.equal(list.entries.length, 1);
    assert.equal(list.entries[0].total, 5);
    const deleted = await fetch(`${baseUrl}/api/entries/2027-01-01`, { method: 'DELETE' });
    assert.equal(deleted.status, 204);
    assert.deepEqual(await (await fetch(`${baseUrl}/api/entries`)).json(), { entries: [] });
    assert.equal((await fetch(`${baseUrl}/api/entries/2027-01-01`, { method: 'DELETE' })).status, 404);
  });
});
