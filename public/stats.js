function entryTotal(entry) {
  if (Number.isFinite(entry.total)) {
    return entry.total;
  }
  return (entry.unassigned || 0) + Object.values(entry.counts || {})
    .reduce((sum, count) => sum + count, 0);
}

export function calculateHenStats(entries, year, hen) {
  const prefix = `${year}-`;
  let total = 0;
  let daysRecorded = 0;
  let bestDay = null;

  for (const entry of entries) {
    if (!entry.date.startsWith(prefix)) {
      continue;
    }
    const count = entry.counts?.[hen.id] || 0;
    if (count === 0) {
      continue;
    }

    total += count;
    daysRecorded += 1;
    if (
      bestDay === null
      || count > bestDay.count
      || (count === bestDay.count && entry.date < bestDay.date)
    ) {
      bestDay = { date: entry.date, count };
    }
  }

  return {
    ...hen,
    total,
    daysRecorded,
    averagePerLayingDay: daysRecorded === 0 ? 0 : total / daysRecorded,
    bestDay,
  };
}

export function calculateYearStats(entries, year, hens = []) {
  const prefix = `${year}-`;
  const yearEntries = entries.filter((entry) => entry.date.startsWith(prefix));
  const monthlyTotals = Array(12).fill(0);
  let total = 0;
  let bestDay = null;

  for (const entry of yearEntries) {
    const count = entryTotal(entry);
    const monthIndex = Number(entry.date.slice(5, 7)) - 1;
    monthlyTotals[monthIndex] += count;
    total += count;

    if (
      bestDay === null
      || count > bestDay.count
      || (count === bestDay.count && entry.date < bestDay.date)
    ) {
      bestDay = { date: entry.date, count };
    }
  }

  const daysRecorded = yearEntries.length;
  return {
    year,
    total,
    daysRecorded,
    averagePerRecordedDay: daysRecorded === 0 ? 0 : total / daysRecorded,
    bestDay,
    monthlyTotals,
    henStats: hens.map((hen) => calculateHenStats(yearEntries, year, hen)),
    unassignedTotal: yearEntries.reduce((sum, entry) => sum + (entry.unassigned || 0), 0),
  };
}

export function getAvailableYears(entries, currentYear) {
  const years = new Set([currentYear]);
  for (const entry of entries) {
    years.add(Number(entry.date.slice(0, 4)));
  }
  return [...years].sort((a, b) => b - a);
}
