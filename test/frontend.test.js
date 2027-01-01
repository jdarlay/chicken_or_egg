import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [html, javascript] = await Promise.all([
  readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
  readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
]);

function tagWithId(id) {
  const match = html.match(new RegExp(`<[^>]+id=["']${id}["'][^>]*>`));
  assert.ok(match, `Élément #${id} introuvable`);
  return match[0];
}

test('tous les identifiants utilisés par le JavaScript existent dans le HTML', () => {
  const ids = [...javascript.matchAll(/byId\('([^']+)'\)/g)].map((match) => match[1]);
  assert.ok(ids.length > 0);
  for (const id of ids) {
    assert.ok(tagWithId(id), `Référence JavaScript orpheline : #${id}`);
  }
  assert.match(html, /id="panel-hens"/);
  assert.match(html, /id="hen-stats-grid"/);
});

test('les actions destructrices sont désactivées avant le premier chargement', () => {
  const controlledIds = [
    'entry-date',
    'unassigned-count',
    'decrease-unassigned',
    'increase-unassigned',
    'save-button',
    'export-button',
    'export-json-button',
    'import-json-button',
    'import-json-input',
    'hen-name',
    'add-hen-button',
  ];

  for (const id of controlledIds) {
    assert.match(tagWithId(id), /\sdisabled(?:\s|=|>)/, `#${id} doit être désactivé initialement`);
  }
  assert.match(tagWithId('entry-form'), /aria-busy="true"/);
  assert.match(tagWithId('hen-form'), /aria-busy="true"/);
  assert.doesNotMatch(javascript, /byId\('entry-count'\)/);
});

test('des boutons de nouvel essai non destructeurs sont prévus', () => {
  for (const id of ['retry-button', 'retry-hens-button']) {
    const retry = tagWithId(id);
    assert.match(retry, /type="button"/);
    assert.match(retry, /\shidden(?:\s|=|>)/);
    assert.doesNotMatch(retry, /\sdisabled(?:\s|=|>)/);
  }
});
