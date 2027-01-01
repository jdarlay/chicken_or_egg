import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateYearStats, getAvailableYears } from '../public/stats.js';
import {
  assertValidHenName,
  henNameKey,
  isValidCount,
  isValidDate,
  isValidHenId,
  ValidationError,
} from '../lib/validation.js';

const hens = [
  { id: 'wasabi', name: 'Wasabi', archived: false },
  { id: 'ginger', name: 'Ginger', archived: false },
  { id: 'daysi', name: 'Daysi', archived: true },
];

const entries = [
  { date: '2026-12-31', counts: { wasabi: 5 }, unassigned: 0, total: 5 },
  { date: '2027-01-01', counts: { wasabi: 2, ginger: 1 }, unassigned: 0, total: 3 },
  { date: '2027-01-02', counts: {}, unassigned: 0, total: 0 },
  { date: '2027-02-01', counts: { wasabi: 3, ginger: 3, daysi: 1 }, unassigned: 0, total: 7 },
  { date: '2027-02-02', counts: { ginger: 7 }, unassigned: 0, total: 7 },
  { date: '2027-02-03', counts: { wasabi: 1 }, unassigned: 2, total: 3 },
  { date: '2028-01-01', counts: { wasabi: 2 }, unassigned: 0, total: 2 },
];

test('calcule les statistiques globales et celles de chaque poule', () => {
  const stats = calculateYearStats(entries, 2027, hens);
  assert.equal(stats.total, 20);
  assert.equal(stats.daysRecorded, 5);
  assert.equal(stats.averagePerRecordedDay, 4);
  assert.deepEqual(stats.bestDay, { date: '2027-02-01', count: 7 });
  assert.equal(stats.monthlyTotals[0], 3);
  assert.equal(stats.monthlyTotals[1], 17);
  assert.equal(stats.monthlyTotals.reduce((sum, value) => sum + value, 0), 20);
  assert.equal(stats.unassignedTotal, 2);

  const [wasabi, ginger, daysi] = stats.henStats;
  assert.equal(wasabi.total, 6);
  assert.equal(wasabi.daysRecorded, 3);
  assert.equal(wasabi.averagePerLayingDay, 2);
  assert.deepEqual(wasabi.bestDay, { date: '2027-02-01', count: 3 });
  assert.equal(ginger.total, 11);
  assert.equal(ginger.daysRecorded, 3);
  assert.deepEqual(ginger.bestDay, { date: '2027-02-02', count: 7 });
  assert.equal(daysi.total, 1);
  assert.equal(daysi.archived, true);
  assert.deepEqual(daysi.bestDay, { date: '2027-02-01', count: 1 });
});

test('retourne des statistiques vides pour une année sans relevé', () => {
  const stats = calculateYearStats(entries, 2025, hens);
  assert.equal(stats.total, 0);
  assert.equal(stats.daysRecorded, 0);
  assert.equal(stats.averagePerRecordedDay, 0);
  assert.equal(stats.bestDay, null);
  assert.equal(stats.unassignedTotal, 0);
  assert.deepEqual(stats.monthlyTotals, Array(12).fill(0));
  for (const hen of stats.henStats) {
    assert.equal(hen.total, 0);
    assert.equal(hen.daysRecorded, 0);
    assert.equal(hen.bestDay, null);
  }
});

test('liste les années par ordre décroissant en incluant l’année courante', () => {
  assert.deepEqual(getAvailableYears(entries, 2027), [2028, 2027, 2026]);
  assert.deepEqual(getAvailableYears([], 2027), [2027]);
});

test('valide les dates, quantités, identifiants et noms de poules', () => {
  assert.equal(isValidDate('2028-02-29'), true);
  assert.equal(isValidDate('2027-02-29'), false);
  assert.equal(isValidDate('2027-13-01'), false);
  assert.equal(isValidDate('01/01/2027'), false);
  assert.equal(isValidCount(0), true);
  assert.equal(isValidCount(12), true);
  assert.equal(isValidCount(-1), false);
  assert.equal(isValidCount(1.5), false);
  assert.equal(isValidCount(100001), false);
  assert.equal(isValidHenId('550e8400-e29b-41d4-a716-446655440000'), true);
  assert.equal(isValidHenId('../secret'), false);
  assert.equal(assertValidHenName('  Wasabi   du jardin  '), 'Wasabi du jardin');
  assert.equal(henNameKey('WASABI'), henNameKey('wasabi'));
  assert.throws(() => assertValidHenName('   '), ValidationError);
  assert.throws(() => assertValidHenName('x'.repeat(41)), ValidationError);
});
