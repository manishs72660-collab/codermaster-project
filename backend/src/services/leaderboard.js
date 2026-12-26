require("../models/Userschema");
const ContestRank = require("../models/Contestrank");
const ContestSubmission = require("../models/ContestSubmission");

const computeLeaderboard = async (contestId) => {
  const ranks = await ContestRank.find({ contestId })
    .populate("userId", "firstName lastName profileImage")
    .lean();

  ranks.sort((a, b) => {
    if (!!a.disqualified !== !!b.disqualified) return a.disqualified ? 1 : -1;
    if (b.totalSolved !== a.totalSolved) return b.totalSolved - a.totalSolved;
    if (!a.lastSolvedAt) return 1;
    if (!b.lastSolvedAt) return -1;
    return new Date(a.lastSolvedAt) - new Date(b.lastSolvedAt);
  });

  let rank = 0;
  return ranks.map((r) => {
    if (!r.disqualified) rank += 1;
    return {
      rank: r.disqualified ? null : rank,
      user: r.userId,
      totalSolved: r.totalSolved,
      lastSolvedAt: r.lastSolvedAt,
      solvedProblems: r.solvedProblems,
      disqualified: !!r.disqualified,
    };
  });
};

// Atomic and idempotent: a problem is counted once even if this runs twice
const recordSolve = async ({ contestId, userId, problemId, solvedAt }) => {
  const attempts = await ContestSubmission.countDocuments({
    contestId,
    userId,
    problemId,
    status: { $in: ["wrong", "error"] },
    submittedAt: { $lt: solvedAt },
  });

  await ContestRank.updateOne(
    { contestId, userId },
    { $setOnInsert: { contestId, userId } },
    { upsert: true }
  );

  await ContestRank.updateOne(
    { contestId, userId, "solvedProblems.problemId": { $ne: problemId } },
    {
      $push: { solvedProblems: { problemId, solvedAt, attempts } },
      $inc: { totalSolved: 1 },
      $max: { lastSolvedAt: solvedAt },
    }
  );
};

module.exports = { computeLeaderboard, recordSolve };