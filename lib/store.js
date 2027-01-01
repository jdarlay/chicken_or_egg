import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  assertValidDate,
  assertValidEntry,
  assertValidHenName,
  henNameKey,
  isValidHenId,
  ValidationError,
} from './validation.js';

export const DEFAULT_HEN_NAMES = ['Wasabi', 'Ginger', 'Daysi'];

function createDefaultHens() {
  return DEFAULT_HEN_NAMES.map((name) => ({
    id: randomUUID(),
    name,
    archived: false,
  }));
}

function normalizeCounts(counts) {
  return Object.fromEntries(
    Object.entries(counts).filter(([, count]) => count > 0),
  );
}

function entryTotal(entry) {
  return entry.unassigned + Object.values(entry.counts)
    .reduce((sum, count) => sum + count, 0);
}

function serializeEntry(date, entry) {
  return {
    date,
    counts: { ...entry.counts },
    unassigned: entry.unassigned,
    total: entryTotal(entry),
  };
}

function requireHen(hens, id) {
  const hen = hens.find((item) => item.id === id);
  if (!hen) {
    throw new ValidationError('Cette poule n’existe pas.');
  }
  return hen;
}

export class EntryStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.hens = [];
    this.entries = new Map();
    this.writeQueue = Promise.resolve();
  }

  async init() {
    let raw;
    try {
      raw = await readFile(this.filePath, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') {
        this.hens = createDefaultHens();
        await this.#persist();
        return;
      }
      throw error;
    }

    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new Error(`Le fichier ${this.filePath} ne contient pas un JSON valide.`);
    }

    if (data?.version === 1) {
      await this.#migrateVersion1(data, raw);
      return;
    }
    if (data?.version !== 2 || !Array.isArray(data.hens) || !Array.isArray(data.entries)) {
      throw new Error(`Le format du fichier ${this.filePath} n’est pas reconnu.`);
    }

    const henIds = new Set();
    const henNames = new Set();
    for (const item of data.hens) {
      if (!isValidHenId(item?.id) || typeof item?.archived !== 'boolean') {
        throw new Error('Le fichier contient une poule invalide.');
      }
      const name = assertValidHenName(item.name);
      const nameKey = henNameKey(name);
      if (henIds.has(item.id) || henNames.has(nameKey)) {
        throw new Error('Le fichier contient des identifiants ou noms de poules dupliqués.');
      }
      henIds.add(item.id);
      henNames.add(nameKey);
      this.hens.push({ id: item.id, name, archived: item.archived });
    }

    for (const item of data.entries) {
      assertValidEntry(item?.date, item?.counts, item?.unassigned, this.hens);
      if (this.entries.has(item.date)) {
        throw new Error(`Le relevé du ${item.date} est présent plusieurs fois.`);
      }
      this.entries.set(item.date, {
        counts: normalizeCounts(item.counts),
        unassigned: item.unassigned,
      });
    }
  }

  async #migrateVersion1(data, raw) {
    if (!Array.isArray(data.entries)) {
      throw new Error('Le fichier version 1 ne contient pas une liste de relevés valide.');
    }

    this.hens = createDefaultHens();
    for (const item of data.entries) {
      assertValidEntry(item?.date, {}, item?.count, this.hens);
      if (this.entries.has(item.date)) {
        throw new Error(`Le relevé du ${item.date} est présent plusieurs fois.`);
      }
      this.entries.set(item.date, { counts: {}, unassigned: item.count });
    }

    const backupPath = `${this.filePath}.v1-backup`;
    try {
      await writeFile(backupPath, raw, {
        encoding: 'utf8',
        flag: 'wx',
        mode: 0o600,
      });
    } catch (error) {
      if (error.code !== 'EEXIST') {
        throw error;
      }
      const existingBackup = await readFile(backupPath, 'utf8');
      if (existingBackup !== raw) {
        throw new Error(`La sauvegarde ${backupPath} est différente du fichier à migrer. Migration annulée.`);
      }
    }
    await this.#persist();
  }

  listHens() {
    return this.hens.map((hen) => ({ ...hen }));
  }

  list() {
    return [...this.entries]
      .map(([date, entry]) => serializeEntry(date, entry))
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  getState() {
    return { hens: this.listHens(), entries: this.list() };
  }

  async addHen(name) {
    const normalizedName = assertValidHenName(name);
    return this.#commit(() => {
      this.#assertUniqueName(normalizedName);
      const hen = { id: randomUUID(), name: normalizedName, archived: false };
      this.hens.push(hen);
      return { hen: { ...hen } };
    });
  }

  async updateHen(id, changes) {
    const hasName = Object.hasOwn(changes, 'name');
    const hasArchived = Object.hasOwn(changes, 'archived');
    if (!hasName && !hasArchived) {
      throw new ValidationError('Indiquez un nom ou un statut d’archivage à modifier.');
    }

    const name = hasName ? assertValidHenName(changes.name) : null;
    if (hasArchived && typeof changes.archived !== 'boolean') {
      throw new ValidationError('Le statut d’archivage doit être vrai ou faux.');
    }

    return this.#commit(() => {
      const hen = requireHen(this.hens, id);
      if (hasName) {
        this.#assertUniqueName(name, id);
        hen.name = name;
      }
      if (hasArchived) {
        hen.archived = changes.archived;
      }
      return { hen: { ...hen } };
    });
  }

  async upsertEntry(date, counts, unassigned = 0) {
    assertValidEntry(date, counts, unassigned, this.hens);
    return this.#commit(() => {
      const existed = this.entries.has(date);
      this.entries.set(date, {
        counts: normalizeCounts(counts),
        unassigned,
      });
      return {
        entry: serializeEntry(date, this.entries.get(date)),
        created: !existed,
      };
    });
  }

  async deleteEntry(date) {
    assertValidDate(date);
    return this.#commit(() => {
      if (!this.entries.has(date)) {
        return { deleted: false };
      }
      this.entries.delete(date);
      return { deleted: true };
    });
  }

  #assertUniqueName(name, exceptId = null) {
    const key = henNameKey(name);
    const duplicate = this.hens.some((hen) => hen.id !== exceptId && henNameKey(hen.name) === key);
    if (duplicate) {
      throw new ValidationError('Une poule porte déjà ce nom.');
    }
  }

  #enqueue(operation) {
    const result = this.writeQueue.then(operation);
    this.writeQueue = result.catch(() => {});
    return result;
  }

  async #commit(mutator) {
    return this.#enqueue(async () => {
      const previousHens = structuredClone(this.hens);
      const previousEntries = structuredClone([...this.entries]);
      try {
        const result = await mutator();
        await this.#persist();
        return result;
      } catch (error) {
        this.hens = previousHens;
        this.entries = new Map(previousEntries);
        throw error;
      }
    });
  }

  async #persist() {
    await mkdir(path.dirname(this.filePath), { recursive: true });
    const temporaryPath = `${this.filePath}.tmp`;
    const data = {
      version: 2,
      hens: this.listHens(),
      entries: this.list().map((entry) => ({
        date: entry.date,
        counts: entry.counts,
        unassigned: entry.unassigned,
      })),
    };

    try {
      await writeFile(temporaryPath, `${JSON.stringify(data, null, 2)}\n`, {
        encoding: 'utf8',
        mode: 0o600,
      });
      await rename(temporaryPath, this.filePath);
    } finally {
      await rm(temporaryPath, { force: true }).catch(() => {});
    }
  }
}
