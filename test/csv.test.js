import test from 'node:test';
import assert from 'node:assert/strict';
import { createEntriesCsv } from '../public/csv.js';

const hens = [
  { id: 'w', name: 'Wasabi', archived: false },
  { id: 'g', name: 'Ginger "G"', archived: false },
];

test('exporte le total, chaque poule et les œufs non attribués', () => {
  const csv = createEntriesCsv([
    { date: '2027-01-01', counts: { w: 2, g: 1 }, unassigned: 1, total: 4 },
  ], hens);

  assert.ok(csv.startsWith('\ufeff"Date";"Total";"Wasabi";'));
  assert.ok(csv.includes('"Ginger ""G"""'));
  assert.ok(csv.includes('"Non attribué"'));
  assert.ok(csv.includes('"2027-01-01";"4";"2";"1";"1"'));
  assert.ok(csv.endsWith('\r\n'));
});

test('calcule un total absent et neutralise les formules de tableur dans les noms', () => {
  const csv = createEntriesCsv([
    { date: '2027-01-02', counts: { w: 2, g: 1 }, unassigned: 1 },
  ], [...hens, { id: 'x', name: '=2+2', archived: true }]);

  assert.ok(csv.includes('"2027-01-02";"4";"2";"1";"0";"1"'));
  assert.ok(csv.includes("'=2+2"));
});
