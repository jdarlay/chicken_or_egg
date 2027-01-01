function entryTotal(entry) {
  if (Number.isFinite(entry.total)) {
    return entry.total;
  }
  return (entry.unassigned || 0) + Object.values(entry.counts || {})
    .reduce((sum, count) => sum + count, 0);
}

function csvCell(value) {
  let text = String(value ?? '');
  if (/^\s*[=+\-@]/.test(text)) {
    text = `'${text}`;
  }
  return `"${text.replaceAll('"', '""')}"`;
}

export function createEntriesCsv(entries, hens) {
  const headers = [
    'Date',
    'Total',
    ...hens.map((hen) => hen.name),
    'Non attribué',
  ];
  const rows = entries.map((entry) => [
    entry.date,
    entryTotal(entry),
    ...hens.map((hen) => entry.counts?.[hen.id] || 0),
    entry.unassigned || 0,
  ]);

  return `\ufeff${[headers, ...rows]
    .map((row) => row.map(csvCell).join(';'))
    .join('\r\n')}\r\n`;
}
