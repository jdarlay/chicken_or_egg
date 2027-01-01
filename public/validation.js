export const MAX_EGGS = 100000;
export const MAX_HEN_NAME_LENGTH = 40;

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
    this.statusCode = 400;
  }
}

export function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const timestamp = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(timestamp)
    && new Date(timestamp).toISOString().slice(0, 10) === value;
}

export function assertValidDate(value) {
  if (!isValidDate(value)) {
    throw new ValidationError('La date doit être valide et au format AAAA-MM-JJ.');
  }
}

export function isValidCount(value) {
  return Number.isInteger(value) && value >= 0 && value <= MAX_EGGS;
}

export function isValidHenId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9-]{1,80}$/.test(value);
}

export function normalizeHenName(value) {
  if (typeof value !== 'string') {
    return '';
  }
  return value.normalize('NFKC').trim().replace(/\s+/gu, ' ');
}

export function assertValidHenName(value) {
  const name = normalizeHenName(value);
  if (name.length === 0 || name.length > MAX_HEN_NAME_LENGTH) {
    throw new ValidationError(`Le nom doit contenir entre 1 et ${MAX_HEN_NAME_LENGTH} caractères.`);
  }
  if (/\p{Cc}/u.test(name)) {
    throw new ValidationError('Le nom contient des caractères non autorisés.');
  }
  return name;
}

export function henNameKey(value) {
  return normalizeHenName(value).toLocaleLowerCase('fr-FR');
}

export function assertValidEntry(date, counts, unassigned, hens) {
  assertValidDate(date);
  if (counts === null || typeof counts !== 'object' || Array.isArray(counts)) {
    throw new ValidationError('Les compteurs par poule doivent être un objet JSON.');
  }
  if (!isValidCount(unassigned)) {
    throw new ValidationError(`Le nombre d’œufs non attribués doit être un entier entre 0 et ${MAX_EGGS}.`);
  }

  const henIds = new Set(hens.map((hen) => hen.id));
  let total = unassigned;
  for (const [henId, count] of Object.entries(counts)) {
    if (!henIds.has(henId)) {
      throw new ValidationError('Un compteur correspond à une poule inconnue.');
    }
    if (!isValidCount(count)) {
      throw new ValidationError(`Chaque compteur doit être un entier entre 0 et ${MAX_EGGS}.`);
    }
    total += count;
  }

  if (total > MAX_EGGS) {
    throw new ValidationError(`Le total quotidien ne peut pas dépasser ${MAX_EGGS} œufs.`);
  }

  return { counts: { ...counts }, unassigned };
}
