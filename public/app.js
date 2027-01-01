import { calculateYearStats, getAvailableYears } from './stats.js';
import { createEntriesCsv } from './csv.js';
import {
  addHen as storeAddHen,
  createBackup,
  deleteEntry as storeDeleteEntry,
  loadState as storeLoadState,
  parseBackup,
  replaceState as storeReplaceState,
  saveEntry as storeSaveEntry,
  updateHen as storeUpdateHen,
} from './local-store.js';

const MAX_EGGS = 100000;
const byId = (id) => document.getElementById(id);

const elements = {
  connectionStatus: byId('connection-status'),
  tabs: [...document.querySelectorAll('[role="tab"][data-tab]')],
  entryPanel: byId('panel-entry'),
  hensPanel: byId('panel-hens'),
  statsPanel: byId('panel-stats'),
  form: byId('entry-form'),
  date: byId('entry-date'),
  henInputs: byId('hen-inputs'),
  unassigned: byId('unassigned-count'),
  decreaseUnassigned: byId('decrease-unassigned'),
  increaseUnassigned: byId('increase-unassigned'),
  entryTotal: byId('entry-total'),
  save: byId('save-button'),
  saveLabel: byId('save-label'),
  retryButtons: [byId('retry-button'), byId('retry-hens-button')],
  formMessage: byId('form-message'),
  formHint: byId('form-hint'),
  historySummary: byId('history-summary'),
  historyList: byId('history-list'),
  historyEmpty: byId('history-empty'),
  exportButton: byId('export-button'),
  exportJsonButton: byId('export-json-button'),
  importJsonButton: byId('import-json-button'),
  importJsonInput: byId('import-json-input'),
  henForm: byId('hen-form'),
  henName: byId('hen-name'),
  addHen: byId('add-hen-button'),
  henFormMessage: byId('hen-form-message'),
  henList: byId('hen-list'),
  henEmpty: byId('hen-empty'),
  yearSelect: byId('year-select'),
  statsEmpty: byId('stats-empty'),
  statTotal: byId('stat-total'),
  statDays: byId('stat-days'),
  statAverage: byId('stat-average'),
  statBest: byId('stat-best'),
  statBestDetail: byId('stat-best-detail'),
  henStatsGrid: byId('hen-stats-grid'),
  monthlyGrid: byId('monthly-grid'),
  toast: byId('toast'),
};

let today = localDateString();
const state = {
  hens: [],
  henNameDrafts: new Map(),
  entries: [],
  revision: 0,
  storageReadable: false,
  selectedYear: Number(today.slice(0, 4)),
  formDirty: false,
  loadStatus: 'loading',
  saving: false,
  exporting: false,
  importing: false,
};

const numberFormatter = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const shortDateFormatter = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const fullDateFormatter = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const monthFormatter = new Intl.DateTimeFormat('fr-FR', {
  month: 'short',
  timeZone: 'UTC',
});

let toastTimer;
let henFocusToRestore = null;
let syncChannel = null;

function localDateString(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function dateFromString(value) {
  return new Date(`${value}T12:00:00`);
}

function formatNumber(value) {
  return numberFormatter.format(value);
}

function showToast(message) {
  window.clearTimeout(toastTimer);
  elements.toast.textContent = message;
  elements.toast.hidden = false;
  toastTimer = window.setTimeout(() => {
    elements.toast.hidden = true;
  }, 3500);
}

function setConnection(status, label) {
  elements.connectionStatus.dataset.state = status;
  elements.connectionStatus.textContent = label;
}

function setMessage(element, message = '', status = '') {
  element.textContent = message;
  element.dataset.state = status;
}

function setFormMessage(message = '', status = '') {
  setMessage(elements.formMessage, message, status);
}

function setHenMessage(message = '', status = '') {
  setMessage(elements.henFormMessage, message, status);
}

function applyLocalState(data, { notify = false } = {}) {
  state.hens = data.hens;
  state.entries = data.entries;
  state.revision = Number.isInteger(data.revision) ? data.revision : 0;
  state.storageReadable = true;
  if (notify) {
    syncChannel?.postMessage({ revision: state.revision });
  }
}

async function syncFromStorage() {
  if (
    state.loadStatus !== 'ready'
    || state.saving
    || state.importing
    || state.formDirty
  ) {
    return;
  }
  try {
    applyLocalState(await storeLoadState());
    renderAll();
  } catch (error) {
    showToast(`Synchronisation impossible : ${error.message}`);
  }
}

async function handleRevisionConflict(error) {
  if (error?.name !== 'RevisionError') {
    return false;
  }

  const message = 'Les données ont changé dans un autre onglet. Opération annulée : vérifiez les données affichées puis réessayez.';
  try {
    applyLocalState(await storeLoadState());
    state.loadStatus = 'ready';
    setConnection('online', 'Stockage local');
    renderAll();
  } catch (loadError) {
    state.loadStatus = 'error';
    state.revision = Number.isInteger(loadError.revision) ? loadError.revision : null;
    state.storageReadable = false;
    setConnection('offline', 'Stockage indisponible');
  }
  setFormMessage(message, 'error');
  setHenMessage(message, 'error');
  showToast(message);
  return true;
}

function updateFormAvailability() {
  const ready = state.loadStatus === 'ready';
  const canEdit = ready && !state.saving;
  elements.date.disabled = !canEdit;
  elements.unassigned.disabled = !canEdit;
  elements.decreaseUnassigned.disabled = !canEdit;
  elements.increaseUnassigned.disabled = !canEdit;
  elements.save.disabled = !canEdit;
  elements.henName.disabled = !canEdit;
  elements.addHen.disabled = !canEdit;
  elements.yearSelect.disabled = !ready;

  for (const control of elements.henInputs.querySelectorAll('input, button')) {
    control.disabled = !canEdit;
  }
  for (const control of elements.henList.querySelectorAll('input, button')) {
    control.disabled = !canEdit;
  }
  for (const button of elements.historyList.querySelectorAll('button[data-action]')) {
    button.disabled = !canEdit;
  }
  for (const button of elements.retryButtons) {
    button.hidden = state.loadStatus !== 'error';
    button.disabled = state.loadStatus === 'loading';
  }
  const busy = state.saving || state.exporting || state.importing;
  const exportDisabled = !ready || busy;
  const importDisabled = state.loadStatus === 'loading'
    || busy
    || !Number.isInteger(state.revision);
  elements.exportButton.disabled = exportDisabled;
  elements.exportJsonButton.disabled = exportDisabled;
  elements.importJsonButton.disabled = importDisabled;
  elements.importJsonInput.disabled = importDisabled;
}

function selectedEntry() {
  return state.entries.find((entry) => entry.date === elements.date.value);
}

function updateFormMode() {
  const existing = selectedEntry();
  elements.saveLabel.textContent = existing ? 'Mettre à jour' : 'Enregistrer';
  elements.formHint.textContent = existing
    ? 'Un relevé existe déjà pour cette date : son ancien contenu sera remplacé.'
    : 'Enregistrer une date déjà saisie remplace son ancien relevé.';
}

function createHenCountInput(hen, value) {
  const wrapper = document.createElement('div');
  wrapper.className = 'hen-entry';
  wrapper.dataset.archived = String(hen.archived);

  const inputId = `hen-count-${hen.id}`;
  const label = document.createElement('label');
  label.className = 'hen-entry-label';
  label.htmlFor = inputId;
  label.textContent = `${hen.name}${hen.archived ? ' (archivée)' : ''}`;

  const stepper = document.createElement('div');
  stepper.className = 'stepper';
  const decrease = document.createElement('button');
  decrease.type = 'button';
  decrease.className = 'stepper-button';
  decrease.dataset.henDelta = '-1';
  decrease.setAttribute('aria-label', `Retirer un œuf à ${hen.name}`);
  decrease.textContent = '−';

  const input = document.createElement('input');
  input.id = inputId;
  input.type = 'number';
  input.inputMode = 'numeric';
  input.min = '0';
  input.max = String(MAX_EGGS);
  input.step = '1';
  input.value = value;
  input.required = true;
  input.dataset.henCount = hen.id;
  input.setAttribute('aria-label', `Nombre d’œufs pour ${hen.name}`);

  const increase = document.createElement('button');
  increase.type = 'button';
  increase.className = 'stepper-button';
  increase.dataset.henDelta = '1';
  increase.setAttribute('aria-label', `Ajouter un œuf à ${hen.name}`);
  increase.textContent = '+';

  stepper.append(decrease, input, increase);
  wrapper.append(label, stepper);
  return wrapper;
}

function renderEntryInputs() {
  const existing = selectedEntry();
  const previousValues = new Map(
    [...elements.henInputs.querySelectorAll('input[data-hen-count]')]
      .map((input) => [input.dataset.henCount, input.value]),
  );
  const preserveDraft = state.formDirty;
  const relevantHens = state.hens.filter((hen) => (
    !hen.archived
    || Object.hasOwn(existing?.counts || {}, hen.id)
    || (preserveDraft && previousValues.has(hen.id))
  ));

  const fragment = document.createDocumentFragment();
  for (const hen of relevantHens) {
    const value = preserveDraft && previousValues.has(hen.id)
      ? previousValues.get(hen.id)
      : String(existing?.counts?.[hen.id] ?? 0);
    fragment.append(createHenCountInput(hen, value));
  }

  if (relevantHens.length === 0) {
    const message = document.createElement('p');
    message.className = 'field-help';
    message.textContent = state.loadStatus === 'loading'
      ? 'Chargement des poules…'
      : 'Ajoutez une poule dans l’onglet Poules, ou utilisez les œufs non attribués.';
    fragment.append(message);
  }
  elements.henInputs.replaceChildren(fragment);

  if (!preserveDraft) {
    elements.unassigned.value = String(existing?.unassigned ?? 0);
  }
  updateEntryTotal();
}

function syncFormToDate() {
  renderEntryInputs();
  updateFormMode();
  updateEntryTotal();
  updateFormAvailability();
}

function getFormCounts() {
  const counts = {};
  for (const input of elements.henInputs.querySelectorAll('input[data-hen-count]')) {
    const value = Number(input.value);
    if (value > 0) {
      counts[input.dataset.henCount] = value;
    }
  }
  return counts;
}

function updateEntryTotal() {
  let total = Number(elements.unassigned.value);
  if (!Number.isFinite(total)) {
    total = 0;
  }
  for (const input of elements.henInputs.querySelectorAll('input[data-hen-count]')) {
    const value = Number(input.value);
    if (Number.isFinite(value)) {
      total += value;
    }
  }
  elements.entryTotal.textContent = `${formatNumber(total)} ${total === 1 ? 'œuf' : 'œufs'}`;
}

function renderHenManagement() {
  elements.henEmpty.hidden = state.hens.length !== 0;
  if (state.hens.length === 0) {
    elements.henEmpty.textContent = state.loadStatus === 'loading'
      ? 'Chargement des poules…'
      : 'Aucune poule enregistrée. Ajoutez la première avec le formulaire ci-dessus.';
  }

  const fragment = document.createDocumentFragment();
  for (const hen of state.hens) {
    const item = document.createElement('article');
    item.className = 'card hen-management-item';
    item.dataset.archived = String(hen.archived);

    const form = document.createElement('form');
    form.className = 'hen-rename-form';
    form.dataset.henId = hen.id;
    const inputId = `hen-name-${hen.id}`;
    const label = document.createElement('label');
    label.className = 'visually-hidden';
    label.htmlFor = inputId;
    label.textContent = `Nom de ${hen.name}`;
    const input = document.createElement('input');
    input.id = inputId;
    input.type = 'text';
    input.maxLength = 40;
    input.autocomplete = 'off';
    input.required = true;
    input.value = state.henNameDrafts.has(hen.id)
      ? state.henNameDrafts.get(hen.id)
      : hen.name;
    const save = document.createElement('button');
    save.type = 'submit';
    save.className = 'button button-small button-secondary';
    save.textContent = 'Enregistrer';
    save.setAttribute('aria-label', `Enregistrer le nouveau nom de ${hen.name}`);
    form.append(label, input, save);

    const status = document.createElement('span');
    status.className = 'hen-status';
    status.dataset.archived = String(hen.archived);
    status.textContent = hen.archived ? 'Archivée' : 'Active';

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'button button-small button-secondary';
    toggle.dataset.action = 'toggle-hen';
    toggle.dataset.henId = hen.id;
    toggle.textContent = hen.archived ? 'Réactiver' : 'Archiver';
    toggle.setAttribute('aria-label', `${hen.archived ? 'Réactiver' : 'Archiver'} ${hen.name}`);

    item.append(form, status, toggle);
    fragment.append(item);
  }
  elements.henList.replaceChildren(fragment);
}

function renderYearOptions() {
  const years = getAvailableYears(state.entries, Number(today.slice(0, 4)));
  if (!years.includes(state.selectedYear)) {
    state.selectedYear = Number(today.slice(0, 4));
  }
  const options = years.map((year) => {
    const option = document.createElement('option');
    option.value = String(year);
    option.textContent = String(year);
    return option;
  });
  elements.yearSelect.replaceChildren(...options);
  elements.yearSelect.value = String(state.selectedYear);
}

function renderHenStats(stats) {
  const fragment = document.createDocumentFragment();
  for (const hen of stats.henStats) {
    const card = document.createElement('article');
    card.className = 'hen-stat-card';
    card.dataset.archived = String(hen.archived);

    const heading = document.createElement('div');
    heading.className = 'hen-stat-heading';
    const name = document.createElement('h4');
    name.textContent = hen.name;
    heading.append(name);
    if (hen.archived) {
      const archived = document.createElement('span');
      archived.className = 'hen-status';
      archived.dataset.archived = 'true';
      archived.textContent = 'Archivée';
      heading.append(archived);
    }

    const total = document.createElement('strong');
    total.textContent = formatNumber(hen.total);
    const unit = document.createElement('span');
    unit.className = 'hen-stat-unit';
    unit.textContent = hen.total === 1 ? 'œuf au total' : 'œufs au total';
    const details = document.createElement('p');
    details.textContent = `${hen.daysRecorded} ${hen.daysRecorded === 1 ? 'jour' : 'jours'} de ponte · moy. ${formatNumber(hen.averagePerLayingDay)} / jour`;
    const best = document.createElement('p');
    best.className = 'field-help';
    best.textContent = hen.bestDay
      ? `Record : ${formatNumber(hen.bestDay.count)} · ${shortDateFormatter.format(dateFromString(hen.bestDay.date))}`
      : 'Aucun œuf attribué sur cette année.';

    card.append(heading, total, unit, details, best);
    fragment.append(card);
  }

  const unassigned = document.createElement('article');
  unassigned.className = 'hen-stat-card hen-stat-unassigned';
  const title = document.createElement('h4');
  title.textContent = 'Non attribué';
  const total = document.createElement('strong');
  total.textContent = formatNumber(stats.unassignedTotal);
  const unit = document.createElement('span');
  unit.className = 'hen-stat-unit';
  unit.textContent = stats.unassignedTotal === 1 ? 'œuf sans pondeuse identifiée' : 'œufs sans pondeuse identifiée';
  unassigned.append(title, total, unit);
  fragment.append(unassigned);

  elements.henStatsGrid.replaceChildren(fragment);
}

function renderStats() {
  const stats = calculateYearStats(state.entries, state.selectedYear, state.hens);
  elements.statTotal.textContent = formatNumber(stats.total);
  elements.statDays.textContent = formatNumber(stats.daysRecorded);
  elements.statAverage.textContent = formatNumber(stats.averagePerRecordedDay);
  elements.statBest.textContent = stats.bestDay ? formatNumber(stats.bestDay.count) : '—';
  elements.statBestDetail.textContent = stats.bestDay
    ? `${stats.bestDay.count === 1 ? 'œuf' : 'œufs'} · ${shortDateFormatter.format(dateFromString(stats.bestDay.date))}`
    : 'Aucun relevé';
  elements.statsEmpty.hidden = stats.daysRecorded !== 0;
  elements.statsEmpty.textContent = `Aucun relevé en ${state.selectedYear}. Ajoutez une saisie dans l’onglet Relevés.`;
  renderHenStats(stats);

  const maximum = Math.max(0, ...stats.monthlyTotals);
  const fragment = document.createDocumentFragment();
  stats.monthlyTotals.forEach((total, monthIndex) => {
    const monthDate = new Date(Date.UTC(state.selectedYear, monthIndex, 1));
    const monthName = monthFormatter.format(monthDate);
    const card = document.createElement('article');
    card.className = 'month-card';
    const heading = document.createElement('div');
    heading.className = 'month-heading';
    const title = document.createElement('h4');
    title.textContent = monthName;
    const value = document.createElement('strong');
    value.textContent = formatNumber(total);
    heading.append(title, value);
    const progress = document.createElement('progress');
    progress.max = maximum === 0 ? 1 : maximum;
    progress.value = total;
    progress.setAttribute('aria-label', `${monthName} ${state.selectedYear} : ${total} ${total === 1 ? 'œuf' : 'œufs'}`);
    const unit = document.createElement('p');
    unit.className = 'field-help';
    unit.textContent = total === 1 ? 'œuf ramassé' : 'œufs ramassés';
    card.append(heading, progress, unit);
    fragment.append(card);
  });
  elements.monthlyGrid.replaceChildren(fragment);
}

function renderHistory() {
  const entries = [...state.entries].sort((a, b) => b.date.localeCompare(a.date));
  const total = entries.reduce((sum, entry) => sum + entry.total, 0);
  elements.historySummary.textContent = entries.length === 0
    ? 'Aucun relevé enregistré'
    : `${entries.length} ${entries.length === 1 ? 'relevé' : 'relevés'} · ${formatNumber(total)} œufs au total`;
  elements.historyEmpty.hidden = entries.length !== 0;
  elements.historyList.hidden = entries.length === 0;

  const fragment = document.createDocumentFragment();
  for (const entry of entries) {
    const item = document.createElement('article');
    item.className = 'history-item';
    const date = document.createElement('time');
    date.className = 'history-date';
    date.dateTime = entry.date;
    date.textContent = shortDateFormatter.format(dateFromString(entry.date));

    const count = document.createElement('strong');
    count.className = 'history-count';
    count.textContent = formatNumber(entry.total);
    const unit = document.createElement('span');
    unit.className = 'history-count-unit';
    unit.textContent = entry.total === 1 ? 'œuf' : 'œufs';
    count.append(unit);

    const details = [];
    for (const hen of state.hens) {
      const henCount = entry.counts?.[hen.id] || 0;
      if (henCount > 0) {
        details.push(`${hen.name} : ${formatNumber(henCount)}`);
      }
    }
    if (entry.unassigned > 0) {
      details.push(`Non attribué : ${formatNumber(entry.unassigned)}`);
    }
    const breakdown = document.createElement('p');
    breakdown.className = 'history-breakdown';
    breakdown.textContent = details.length > 0 ? details.join(' · ') : 'Aucun œuf ramassé';

    const actions = document.createElement('div');
    actions.className = 'history-actions';
    const editButton = document.createElement('button');
    editButton.type = 'button';
    editButton.className = 'button button-small button-secondary';
    editButton.dataset.action = 'edit';
    editButton.dataset.date = entry.date;
    editButton.textContent = 'Modifier';
    editButton.setAttribute('aria-label', `Modifier le relevé du ${fullDateFormatter.format(dateFromString(entry.date))}`);
    const deleteButton = document.createElement('button');
    deleteButton.type = 'button';
    deleteButton.className = 'button button-small button-danger';
    deleteButton.dataset.action = 'delete';
    deleteButton.dataset.date = entry.date;
    deleteButton.textContent = 'Supprimer';
    deleteButton.setAttribute('aria-label', `Supprimer le relevé du ${fullDateFormatter.format(dateFromString(entry.date))}`);
    actions.append(editButton, deleteButton);

    item.append(date, count, breakdown, actions);
    fragment.append(item);
  }
  elements.historyList.replaceChildren(fragment);
}

function captureHenFocus() {
  const active = document.activeElement;
  if (!active || !elements.henList.contains(active)) {
    return null;
  }

  const toggle = active.closest?.('button[data-action="toggle-hen"]');
  if (toggle) {
    return { type: 'toggle', henId: toggle.dataset.henId };
  }
  const form = active.closest?.('form[data-hen-id]');
  if (!form) {
    return null;
  }
  if (active.matches('input')) {
    return {
      type: 'input',
      henId: form.dataset.henId,
      selectionStart: active.selectionStart,
      selectionEnd: active.selectionEnd,
    };
  }
  if (active.matches('button[type="submit"]')) {
    return { type: 'save', henId: form.dataset.henId };
  }
  return null;
}

function restoreHenFocus(focus) {
  if (!focus) {
    return;
  }
  const form = [...elements.henList.querySelectorAll('form[data-hen-id]')]
    .find((item) => item.dataset.henId === focus.henId);
  if (!form) {
    return;
  }

  let target;
  if (focus.type === 'toggle') {
    target = form.closest('.hen-management-item')?.querySelector('button[data-action="toggle-hen"]');
  } else if (focus.type === 'save') {
    target = form.querySelector('button[type="submit"]');
  } else {
    target = form.querySelector('input');
  }
  if (!target) {
    return;
  }
  if (target.disabled) {
    henFocusToRestore = focus;
    return;
  }

  target.focus({ preventScroll: true });
  if (
    focus.type === 'input'
    && Number.isInteger(focus.selectionStart)
    && Number.isInteger(focus.selectionEnd)
  ) {
    target.setSelectionRange(focus.selectionStart, focus.selectionEnd);
  }
  if (henFocusToRestore === focus) {
    henFocusToRestore = null;
  }
}

function renderAll() {
  const focusedHenControl = captureHenFocus() || henFocusToRestore;
  renderEntryInputs();
  renderHenManagement();
  renderYearOptions();
  renderStats();
  renderHistory();
  updateFormMode();
  updateEntryTotal();
  updateFormAvailability();
  restoreHenFocus(focusedHenControl);
}

function refreshToday() {
  const newToday = localDateString();
  if (newToday === today) {
    return;
  }
  if (state.saving) {
    window.setTimeout(refreshToday, 1000);
    return;
  }

  const previousToday = today;
  const previousYear = Number(previousToday.slice(0, 4));
  today = newToday;
  if (elements.date.value === previousToday && !state.formDirty) {
    elements.date.value = today;
  }
  if (state.selectedYear === previousYear) {
    state.selectedYear = Number(today.slice(0, 4));
  }
  renderAll();
}

function scheduleDateRefresh() {
  const now = new Date();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const delay = tomorrow.getTime() - now.getTime() + 1000;
  window.setTimeout(() => {
    refreshToday();
    scheduleDateRefresh();
  }, delay);
}

async function loadEntries() {
  if (state.saving) {
    return;
  }

  state.loadStatus = 'loading';
  elements.form.setAttribute('aria-busy', 'true');
  elements.henForm.setAttribute('aria-busy', 'true');
  updateFormAvailability();
  setFormMessage('Chargement des relevés…', 'pending');
  setHenMessage('Chargement des poules…', 'pending');

  try {
    const data = await storeLoadState();
    applyLocalState(data);
    state.loadStatus = 'ready';
    setConnection('online', 'Stockage local');
    renderAll();
    setFormMessage();
    setHenMessage();
  } catch (error) {
    state.loadStatus = 'error';
    state.revision = Number.isInteger(error.revision) ? error.revision : null;
    state.storageReadable = false;
    setConnection('offline', 'Stockage indisponible');
    elements.historySummary.textContent = 'Impossible de charger les relevés.';
    const recovery = Number.isInteger(state.revision)
      ? 'Vous pouvez réessayer ou importer une sauvegarde JSON pour restaurer les données.'
      : 'Réessayez avant de saisir : aucune donnée n’a été modifiée.';
    setFormMessage(`${error.message} ${recovery}`, 'error');
    setHenMessage(`${error.message} ${recovery}`, 'error');
  } finally {
    elements.form.setAttribute('aria-busy', String(state.saving));
    elements.henForm.setAttribute('aria-busy', String(state.saving));
    updateFormAvailability();
  }
}

function activateTab(name, { focus = false } = {}) {
  const panels = {
    entry: elements.entryPanel,
    hens: elements.hensPanel,
    stats: elements.statsPanel,
  };
  if (!panels[name]) {
    return;
  }

  for (const tab of elements.tabs) {
    const selected = tab.dataset.tab === name;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    if (selected && focus) {
      tab.focus();
    }
  }
  for (const [panelName, panel] of Object.entries(panels)) {
    panel.hidden = panelName !== name;
  }
}

function changeInputCount(input, delta) {
  if (input.disabled || state.loadStatus !== 'ready' || state.saving) {
    return;
  }
  const current = Number(input.value);
  const base = Number.isFinite(current) ? Math.trunc(current) : 0;
  input.value = String(Math.min(MAX_EGGS, Math.max(0, base + delta)));
  state.formDirty = true;
  setFormMessage();
  updateEntryTotal();
}

function setFormBusy(busy, busyLabel = 'Enregistrement…') {
  if (busy) {
    henFocusToRestore = captureHenFocus() || henFocusToRestore;
  }
  state.saving = busy;
  elements.form.setAttribute('aria-busy', String(busy));
  elements.henForm.setAttribute('aria-busy', String(busy));
  updateFormAvailability();
  if (busy) {
    elements.saveLabel.textContent = busyLabel;
  } else {
    updateFormMode();
    const focus = henFocusToRestore;
    henFocusToRestore = null;
    restoreHenFocus(focus);
  }
}

async function saveEntry(event) {
  event.preventDefault();
  if (state.loadStatus !== 'ready' || state.saving) {
    return;
  }
  if (!elements.form.checkValidity()) {
    elements.form.reportValidity();
    return;
  }

  const date = elements.date.value;
  const counts = getFormCounts();
  const unassigned = Number(elements.unassigned.value);
  setFormBusy(true);
  setFormMessage('Enregistrement en cours…', 'pending');

  try {
    const result = await storeSaveEntry(date, counts, unassigned, state.revision);
    state.formDirty = false;
    applyLocalState(result.state, { notify: true });
    setConnection('online', 'Stockage local');
    renderAll();
    setFormMessage(`Relevé du ${fullDateFormatter.format(dateFromString(date))} enregistré.`, 'success');
    showToast('Relevé enregistré sur cet appareil.');
  } catch (error) {
    if (await handleRevisionConflict(error)) {
      return;
    }
    setFormMessage(error.message, 'error');
  } finally {
    setFormBusy(false);
  }
}

function editEntry(date) {
  if (state.loadStatus !== 'ready' || state.saving || !selectedEntryByDate(date)) {
    return;
  }
  activateTab('entry');
  elements.date.value = date;
  state.formDirty = false;
  setFormMessage();
  syncFormToDate();
  elements.form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const firstInput = elements.henInputs.querySelector('input') || elements.unassigned;
  firstInput.focus({ preventScroll: true });
}

function selectedEntryByDate(date) {
  return state.entries.find((entry) => entry.date === date);
}

async function deleteEntry(date) {
  if (state.loadStatus !== 'ready' || state.saving) {
    return;
  }
  const formattedDate = fullDateFormatter.format(dateFromString(date));
  if (!window.confirm(`Supprimer définitivement le relevé du ${formattedDate} ?`)) {
    return;
  }

  setFormBusy(true, 'Suppression…');
  setFormMessage('Suppression en cours…', 'pending');
  try {
    const result = await storeDeleteEntry(date, state.revision);
    if (elements.date.value === date) {
      state.formDirty = false;
    }
    applyLocalState(result.state, { notify: true });
    renderAll();
    setFormMessage(`Relevé du ${formattedDate} supprimé.`, 'success');
    showToast('Relevé supprimé.');
  } catch (error) {
    if (await handleRevisionConflict(error)) {
      return;
    }
    setFormMessage(error.message, 'error');
    showToast(error.message);
  } finally {
    setFormBusy(false);
  }
}

async function addHen(event) {
  event.preventDefault();
  if (state.loadStatus !== 'ready' || state.saving) {
    return;
  }
  if (!elements.henForm.checkValidity()) {
    elements.henForm.reportValidity();
    return;
  }

  setFormBusy(true, 'Ajout…');
  setHenMessage('Ajout en cours…', 'pending');
  try {
    const result = await storeAddHen(elements.henName.value, state.revision);
    applyLocalState(result.state, { notify: true });
    elements.henName.value = '';
    renderAll();
    setHenMessage(`${result.hen.name} a été ajoutée.`, 'success');
    showToast('Poule ajoutée.');
  } catch (error) {
    if (await handleRevisionConflict(error)) {
      return;
    }
    setHenMessage(error.message, 'error');
  } finally {
    setFormBusy(false);
  }
}

async function renameHen(event) {
  const form = event.target.closest?.('form[data-hen-id]');
  if (!form) {
    return;
  }
  event.preventDefault();
  if (state.loadStatus !== 'ready' || state.saving) {
    return;
  }
  if (!form.checkValidity()) {
    form.reportValidity();
    return;
  }

  const id = form.dataset.henId;
  const name = form.querySelector('input').value;
  setFormBusy(true, 'Renommage…');
  setHenMessage('Renommage en cours…', 'pending');
  try {
    const result = await storeUpdateHen(id, { name }, state.revision);
    state.henNameDrafts.delete(id);
    applyLocalState(result.state, { notify: true });
    renderAll();
    setHenMessage(`Le nom a été remplacé par ${result.hen.name}.`, 'success');
    showToast('Nom de la poule mis à jour.');
  } catch (error) {
    if (await handleRevisionConflict(error)) {
      return;
    }
    setHenMessage(error.message, 'error');
  } finally {
    setFormBusy(false);
  }
}

async function toggleHen(id) {
  if (state.loadStatus !== 'ready' || state.saving) {
    return;
  }
  const hen = state.hens.find((item) => item.id === id);
  if (!hen) {
    return;
  }

  setFormBusy(true, 'Modification…');
  setHenMessage('Modification en cours…', 'pending');
  try {
    const result = await storeUpdateHen(id, { archived: !hen.archived }, state.revision);
    applyLocalState(result.state, { notify: true });
    renderAll();
    setHenMessage(`${result.hen.name} est maintenant ${result.hen.archived ? 'archivée' : 'active'}.`, 'success');
    showToast(result.hen.archived ? 'Poule archivée, historique conservé.' : 'Poule réactivée.');
  } catch (error) {
    if (await handleRevisionConflict(error)) {
      return;
    }
    setHenMessage(error.message, 'error');
  } finally {
    setFormBusy(false);
  }
}

function downloadFile(content, type, filename) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportCsv() {
  if (state.loadStatus !== 'ready' || state.saving || state.exporting || state.importing) {
    return;
  }

  state.exporting = true;
  elements.exportButton.textContent = 'Export…';
  updateFormAvailability();
  try {
    const data = await storeLoadState();
    if (data.entries.length === 0) {
      showToast('Aucun relevé à exporter.');
      return;
    }
    downloadFile(
      createEntriesCsv(data.entries, data.hens),
      'text/csv;charset=utf-8',
      `oeufs-${localDateString()}.csv`,
    );
    showToast('Export CSV préparé avec les données à jour.');
  } catch (error) {
    showToast(`Export impossible : ${error.message}`);
  } finally {
    state.exporting = false;
    elements.exportButton.textContent = 'Exporter CSV';
    updateFormAvailability();
  }
}

async function exportJson() {
  if (state.loadStatus !== 'ready' || state.saving || state.exporting || state.importing) {
    return;
  }

  state.exporting = true;
  elements.exportJsonButton.textContent = 'Export…';
  updateFormAvailability();
  try {
    const data = await storeLoadState();
    const backup = createBackup(data);
    const filename = `mes-oeufs-${localDateString()}.json`;

    if (typeof File !== 'undefined' && typeof navigator.canShare === 'function') {
      const file = new File([backup], filename, { type: 'application/json' });
      if (navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: 'Sauvegarde Mes œufs' });
          showToast('Sauvegarde JSON partagée.');
          return;
        } catch (error) {
          if (error.name === 'AbortError') {
            showToast('Partage annulé.');
            return;
          }
        }
      }
    }

    downloadFile(backup, 'application/json;charset=utf-8', filename);
    showToast('Sauvegarde JSON préparée.');
  } catch (error) {
    showToast(`Export impossible : ${error.message}`);
  } finally {
    state.exporting = false;
    elements.exportJsonButton.textContent = 'Sauvegarde JSON';
    updateFormAvailability();
  }
}

async function importJsonFile(event) {
  const input = event.target;
  const file = input.files?.[0];
  const canAttempt = state.loadStatus === 'ready' || state.loadStatus === 'error';
  if (
    !file
    || !canAttempt
    || !Number.isInteger(state.revision)
    || state.saving
    || state.exporting
    || state.importing
  ) {
    input.value = '';
    return;
  }

  state.importing = true;
  elements.importJsonButton.textContent = 'Import…';
  setFormBusy(true, 'Import…');
  updateFormAvailability();

  try {
    const imported = parseBackup(await file.text());
    const currentData = state.storageReadable
      ? `${state.hens.length} poules et ${state.entries.length} relevés`
      : 'un stockage local illisible';
    const confirmed = window.confirm(
      `Importer « ${file.name} » remplacera ${currentData}. Le fichier original ne sera pas modifié. Continuer ?`,
    );
    if (!confirmed) {
      showToast('Import annulé.');
      return;
    }

    const data = await storeReplaceState(imported, state.revision);
    state.formDirty = false;
    state.henNameDrafts.clear();
    applyLocalState(data, { notify: true });
    state.loadStatus = 'ready';
    setConnection('online', 'Stockage local');
    renderAll();
    setFormMessage(`Import de ${file.name} terminé. Pensez à exporter une nouvelle sauvegarde.`, 'success');
    showToast('Sauvegarde importée sur cet appareil.');
  } catch (error) {
    if (await handleRevisionConflict(error)) {
      return;
    }
    setFormMessage(`Import impossible : ${error.message}`, 'error');
    showToast(`Import impossible : ${error.message}`);
  } finally {
    state.importing = false;
    setFormBusy(false);
    elements.importJsonButton.textContent = 'Importer JSON';
    input.value = '';
    updateFormAvailability();
  }
}

async function init() {
  if (typeof BroadcastChannel !== 'undefined') {
    syncChannel = new BroadcastChannel('mes-oeufs-sync');
    syncChannel.addEventListener('message', syncFromStorage);
  }
  for (const button of elements.retryButtons) {
    button.addEventListener('click', () => loadEntries());
  }
  elements.date.value = today;
  renderAll();
  activateTab({ '#poules': 'hens', '#statistiques': 'stats' }[window.location.hash] || 'entry');

  for (const tab of elements.tabs) {
    tab.addEventListener('click', () => activateTab(tab.dataset.tab));
    tab.addEventListener('keydown', (event) => {
      const currentIndex = elements.tabs.indexOf(tab);
      let nextIndex;
      if (event.key === 'ArrowRight') {
        nextIndex = (currentIndex + 1) % elements.tabs.length;
      } else if (event.key === 'ArrowLeft') {
        nextIndex = (currentIndex - 1 + elements.tabs.length) % elements.tabs.length;
      } else if (event.key === 'Home') {
        nextIndex = 0;
      } else if (event.key === 'End') {
        nextIndex = elements.tabs.length - 1;
      } else {
        return;
      }
      event.preventDefault();
      activateTab(elements.tabs[nextIndex].dataset.tab, { focus: true });
    });
  }

  elements.date.addEventListener('change', () => {
    state.formDirty = false;
    setFormMessage();
    syncFormToDate();
  });
  elements.unassigned.addEventListener('input', () => {
    state.formDirty = true;
    setFormMessage();
    updateEntryTotal();
  });
  elements.decreaseUnassigned.addEventListener('click', () => changeInputCount(elements.unassigned, -1));
  elements.increaseUnassigned.addEventListener('click', () => changeInputCount(elements.unassigned, 1));
  elements.henInputs.addEventListener('click', (event) => {
    const button = event.target.closest?.('button[data-hen-delta]');
    if (!button) {
      return;
    }
    const input = button.closest('.hen-entry').querySelector('input[data-hen-count]');
    changeInputCount(input, Number(button.dataset.henDelta));
  });
  elements.henInputs.addEventListener('input', (event) => {
    if (event.target.matches('input[data-hen-count]')) {
      state.formDirty = true;
      setFormMessage();
      updateEntryTotal();
    }
  });
  elements.form.addEventListener('submit', saveEntry);
  elements.henForm.addEventListener('submit', addHen);
  elements.henName.addEventListener('input', () => setHenMessage());
  elements.henList.addEventListener('submit', renameHen);
  elements.henList.addEventListener('input', (event) => {
    const form = event.target.closest?.('form[data-hen-id]');
    if (form && event.target.matches('input')) {
      const hen = state.hens.find((item) => item.id === form.dataset.henId);
      if (hen && event.target.value === hen.name) {
        state.henNameDrafts.delete(hen.id);
      } else if (hen) {
        state.henNameDrafts.set(hen.id, event.target.value);
      }
    }
    setHenMessage();
  });
  elements.henList.addEventListener('click', (event) => {
    const button = event.target.closest?.('button[data-action="toggle-hen"]');
    if (button) {
      toggleHen(button.dataset.henId);
    }
  });
  elements.yearSelect.addEventListener('change', () => {
    state.selectedYear = Number(elements.yearSelect.value);
    renderStats();
  });
  elements.exportButton.addEventListener('click', exportCsv);
  elements.exportJsonButton.addEventListener('click', exportJson);
  elements.importJsonButton.addEventListener('click', () => elements.importJsonInput.click());
  elements.importJsonInput.addEventListener('change', importJsonFile);
  elements.historyList.addEventListener('click', (event) => {
    const button = event.target.closest?.('button[data-action]');
    if (!button) {
      return;
    }
    if (button.dataset.action === 'edit') {
      editEntry(button.dataset.date);
    } else if (button.dataset.action === 'delete') {
      deleteEntry(button.dataset.date);
    }
  });

  window.addEventListener('focus', () => {
    refreshToday();
    syncFromStorage();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      refreshToday();
      syncFromStorage();
    }
  });
  scheduleDateRefresh();
  await loadEntries();
}

init().catch((error) => {
  state.loadStatus = 'error';
  state.revision = Number.isInteger(error.revision) ? error.revision : null;
  state.storageReadable = false;
  setConnection('offline', 'Stockage indisponible');
  setFormMessage(`Impossible d’initialiser l’application : ${error.message}`, 'error');
  setHenMessage(`Impossible d’initialiser l’application : ${error.message}`, 'error');
  updateFormAvailability();
});
