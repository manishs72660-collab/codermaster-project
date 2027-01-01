const IST_TIME_ZONE = "Asia/Kolkata";

function getIstDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: IST_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const values = Object.fromEntries(
    parts.filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value])
  );

  return `${values.year}-${values.month}-${values.day}`;
}

function shiftDateKey(dateKey, days) {
  const date = new Date(`${dateKey}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function calculateCurrentStreak(solvedDateKeys, now = new Date()) {
  if (!Array.isArray(solvedDateKeys) || !solvedDateKeys.length) return 0;

  const uniqueDates = [...new Set(solvedDateKeys)].sort().reverse();
  let expected = getIstDateKey(now);
  let streak = 0;

  for (const solvedDate of uniqueDates) {
    if (solvedDate === expected) {
      streak++;
      expected = shiftDateKey(expected, -1);
    } else if (solvedDate > expected) {
      continue;
    } else {
      break;
    }
  }

  return streak;
}

function getIstYearRange(year) {
  const start = new Date(`${year}-01-01T00:00:00.000+05:30`);
  const end = new Date(`${year + 1}-01-01T00:00:00.000+05:30`);
  return { start, end };
}

module.exports = {
  IST_TIME_ZONE,
  getIstDateKey,
  shiftDateKey,
  calculateCurrentStreak,
  getIstYearRange,
};
