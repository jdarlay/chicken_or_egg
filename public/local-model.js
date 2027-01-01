import {
  assertValidDate,
  assertValidEntry,
  assertValidHenName,
  henNameKey,
  isValidHenId,
  ValidationError,
} from './validation.js';

export const DEFAULT_HEN_NAMES = ['Wasabi', 'Ginger', 'Daysi'];

function createId() {
  if (!globalThis.crypto) {
    throw new Error('Le générateur sécurisé d’identifiants n’est pas disponible.');
  }
  if (typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }

  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function createDefaultHens() {
  return DEFAULT_HEN_NAMES.map((name) => ({
    id: createId(),
    name,
    archived: false,
  }));
}

export function createDefaultState() {
  return { hens: createDefaultHens(), entries: [] };
}

function normalizeCounts(counts) {
  return Object.fromEntries(
    Object.entries(counts).filter(([, count]) => count > 0),
  );
}

function normalizeEntry(item, hens) {
  assertValidEntry(item?.date, item?.counts, item?.unassigned, hens);
  const counts = normalizeCounts(item.counts);
  const total = item.unassigned + Object.values(counts)
    .reduce((sum, count) => sum + count, 0);

  if (Object.hasOwn(item, 'total') && item.total !== total) {
    throw new ValidationError(`Le total du relevé du ${item.date} est incohérent.`);
  }

  return {
    date: item.date,
    counts,
    unassigned: item.unassigned,
    total,
  };
}

function normalizeStateData(data) {
  if (data?.version !== 2 || !Array.isArray(data.hens) || !Array.isArray(data.entries)) {
    throw new ValidationError('Le format des données version 2 n’est pas reconnu.');
  }

  const hens = [];
  const ids = new Set();
  const names = new Set();
  for (const item of data.hens) {
    if (!isValidHenId(item?.id) || typeof item?.archived !== 'boolean') {
      throw new ValidationError('Le fichier contient une poule invalide.');
    }
    const name = assertValidHenName(item.name);
    const nameKey = henNameKey(name);
    if (ids.has(item.id) || names.has(nameKey)) {
      throw new ValidationError('Le fichier contient des identifiants ou noms de poules dupliqués.');
    }
    ids.add(item.id);
    names.add(nameKey);
    hens.push({ id: item.id, name, archived: item.archived });
  }

  const entries = [];
  const dates = new Set();
  for (const item of data.entries) {
    if (dates.has(item?.date)) {
      throw new ValidationError(`Le relevé du ${item?.date} est présent plusieurs fois.`);
    }
    dates.add(item?.date);
    entries.push(normalizeEntry(item, hens));
  }
  entries.sort((a, b) => a.date.localeCompare(b.date));

  return { hens, entries };
}

export function normalizeState(state) {
  return normalizeStateData({
    version: 2,
    hens: state?.hens,
    entries: state?.entries,
  });
}

function migrateVersion1(data) {
  if (!Array.isArray(data.entries)) {
    throw new ValidationError('Le fichier version 1 ne contient pas une liste de relevés valide.');
  }

  const state = createDefaultState();
  const dates = new Set();
  for (const item of data.entries) {
    assertValidEntry(item?.date, {}, item?.count, state.hens);
    if (dates.has(item.date)) {
      throw new ValidationError(`Le relevé du ${item.date} est présent plusieurs fois.`);
    }
    dates.add(item.date);
    state.entries.push({
      date: item.date,
      counts: {},
      unassigned: item.count,
      total: item.count,
    });
  }
  return normalizeState(state);
}

export function parseBackup(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ValidationError('Le fichier sélectionné ne contient pas un JSON valide.');
  }

  if (data?.application && data.application !== 'mes-oeufs') {
    throw new ValidationError('Ce fichier appartient à une autre application.');
  }
  if (data?.version === 1) {
    return migrateVersion1(data);
  }
  if (data?.version === 2) {
    return normalizeStateData(data);
  }
  throw new ValidationError('La version de ce fichier de sauvegarde n’est pas reconnue.');
}

export function createBackup(state) {
  const normalized = normalizeState(state);
  const payload = {
    application: 'mes-oeufs',
    version: 2,
    exportedAt: new Date().toISOString(),
    hens: normalized.hens,
    entries: normalized.entries.map((entry) => ({
      date: entry.date,
      counts: entry.counts,
      unassigned: entry.unassigned,
    })),
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

export function addHenToState(state, name) {
  const normalized = normalizeState(state);
  const validName = assertValidHenName(name);
  const key = henNameKey(validName);
  if (normalized.hens.some((hen) => henNameKey(hen.name) === key)) {
    throw new ValidationError('Une poule porte déjà ce nom.');
  }

  const hen = { id: createId(), name: validName, archived: false };
  return {
    state: { ...normalized, hens: [...normalized.hens, hen] },
    result: { hen: { ...hen } },
  };
}

export function updateHenInState(state, id, changes) {
  if (changes === null || typeof changes !== 'object' || Array.isArray(changes)) {
    throw new ValidationError('Les modifications de la poule sont invalides.');
  }
  const hasName = Object.hasOwn(changes, 'name');
  const hasArchived = Object.hasOwn(changes, 'archived');
  if (!hasName && !hasArchived) {
    throw new ValidationError('Indiquez un nom ou un statut d’archivage à modifier.');
  }

  const name = hasName ? assertValidHenName(changes.name) : null;
  if (hasArchived && typeof changes.archived !== 'boolean') {
    throw new ValidationError('Le statut d’archivage doit être vrai ou faux.');
  }

  const normalized = normalizeState(state);
  const index = normalized.hens.findIndex((hen) => hen.id === id);
  if (index === -1) {
    throw new ValidationError('Cette poule n’existe pas.');
  }
  if (hasName) {
    const key = henNameKey(name);
    if (normalized.hens.some((hen) => hen.id !== id && henNameKey(hen.name) === key)) {
      throw new ValidationError('Une poule porte déjà ce nom.');
    }
  }

  const hens = normalized.hens.map((hen, itemIndex) => {
    if (itemIndex !== index) {
      return hen;
    }
    return {
      ...hen,
      ...(hasName ? { name } : {}),
      ...(hasArchived ? { archived: changes.archived } : {}),
    };
  });
  return {
    state: { ...normalized, hens },
    result: { hen: { ...hens[index] } },
  };
}

export function upsertEntryInState(state, date, counts, unassigned = 0) {
  const normalized = normalizeState(state);
  assertValidEntry(date, counts, unassigned, normalized.hens);
  const entry = normalizeEntry({ date, counts, unassigned }, normalized.hens);
  const existed = normalized.entries.some((item) => item.date === date);
  const entries = [
    ...normalized.entries.filter((item) => item.date !== date),
    entry,
  ].sort((a, b) => a.date.localeCompare(b.date));

  return {
    state: { ...normalized, entries },
    result: {
      entry: { ...entry, counts: { ...entry.counts } },
      created: !existed,
    },
  };
}

export function deleteEntryFromState(state, date) {
  assertValidDate(date);
  const normalized = normalizeState(state);
  const deleted = normalized.entries.some((entry) => entry.date === date);
  return {
    state: {
      ...normalized,
      entries: normalized.entries.filter((entry) => entry.date !== date),
    },
    result: { deleted },
  };
}
