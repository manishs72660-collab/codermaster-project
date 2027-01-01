const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");

const sourcePath = (file) => path.join(__dirname, "..", "src", file);

const rankResolved = require.resolve(sourcePath("models/Contestrank"));
const submissionResolved = require.resolve(sourcePath("models/ContestSubmission"));

require.cache[rankResolved] = {
  id: rankResolved,
  filename: rankResolved,
  loaded: true,
  exports: {
    find: () => ({
      populate() { return this; },
      lean: async () => [
        { contestId: "contest-1", userId: { _id: "u1" }, totalSolved: 2, lastSolvedAt: new Date("2027-01-01"), solvedProblems: [], disqualified: false },
        { contestId: "contest-1", userId: { _id: "u2" }, totalSolved: 2, lastSolvedAt: new Date("2027-01-02"), solvedProblems: [], disqualified: false },
        { contestId: "contest-1", userId: { _id: "u3" }, totalSolved: 1, lastSolvedAt: new Date("2027-01-01"), solvedProblems: [], disqualified: false },
      ],
    }),
  },
};

require.cache[submissionResolved] = {
  id: submissionResolved,
  filename: submissionResolved,
  loaded: true,
  exports: {},
};

const { computeLeaderboard } = require(sourcePath("services/leaderboard"));

test("contest leaderboard preserves score and solve-time ranking order", async () => {
  const result = await computeLeaderboard("contest-1");

  assert.deepEqual(result.map((row) => [row.rank, row.user._id]), [
    [1, "u1"],
    [2, "u2"],
    [3, "u3"],
  ]);
});
