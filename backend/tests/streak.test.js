const test = require("node:test");
const assert = require("node:assert/strict");
const {
  getIstDateKey,
  calculateCurrentStreak,
  shiftDateKey,
  getIstYearRange,
} = require("../src/utils/streak");

test("maps UTC timestamps to India calendar boundaries", () => {
  assert.equal(getIstDateKey(new Date("2027-01-01T18:29:59.000Z")), "2027-01-01");
  assert.equal(getIstDateKey(new Date("2027-01-01T18:30:00.000Z")), "2027-01-02");
  assert.equal(getIstDateKey(new Date("2027-01-01T23:59:59.000Z")), "2027-01-02");
  assert.equal(getIstDateKey(new Date("2027-01-02T00:00:00.000Z")), "2027-01-02");
  assert.equal(getIstDateKey(new Date("2027-01-02T18:29:59.000Z")), "2027-01-02");
});

test("handles the 5:30 AM IST UTC boundary", () => {
  assert.equal(getIstDateKey(new Date("2027-01-31T23:59:59.000Z")), "2027-02-01");
  assert.equal(getIstDateKey(new Date("2027-02-01T00:00:00.000Z")), "2027-02-01");
});

test("counts consecutive IST days and deduplicates one IST day", () => {
  const now = new Date("2027-01-03T12:00:00.000Z");
  assert.equal(
    calculateCurrentStreak(["2027-01-01", "2027-01-02", "2027-01-02", "2027-01-03"], now),
    3
  );
});

test("handles year and month transitions", () => {
  assert.equal(shiftDateKey("2027-01-01", -1), "2026-12-31");
  assert.equal(shiftDateKey("2027-03-01", -1), "2027-02-28");
  const now = new Date("2027-01-02T12:00:00.000Z");
  assert.equal(calculateCurrentStreak(["2026-12-31", "2027-01-01", "2027-01-02"], now), 3);
});

test("returns zero when no solve is on the current IST day or later consecutive day", () => {
  const now = new Date("2027-01-03T12:00:00.000Z");
  assert.equal(calculateCurrentStreak(["2027-01-01"], now), 0);
});

test("creates IST year boundaries in UTC", () => {
  const { start, end } = getIstYearRange(2027);
  assert.equal(start.toISOString(), "2026-12-31T18:30:00.000Z");
  assert.equal(end.toISOString(), "2027-12-31T18:30:00.000Z");
});
