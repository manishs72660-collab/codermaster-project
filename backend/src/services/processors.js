// One processor per job type. Each one is safe to run again (BullMQ retries).
const Submission = require("../models/Submission");
const ContestSubmission = require("../models/ContestSubmission");
const UserProblem = require("../models/Userdetail");
const DuelRoom = require("../models/DuelRoom");
const DuelStats = require("../models/DuelStats");
const { calculateElo } = require("../utils/eloCalculator");
const { judge } = require("./judgeService");
const { computeLeaderboard, recordSolve } = require("./leaderboard");
const { emit } = require("./realtime");

// Judge once and store the verdict; a retry reuses the stored verdict
async function judgeAndStore(Model, id, data) {
  let doc = await Model.findById(id);
  if (!doc) return null;
  if (doc.status !== "pending") return doc;

  const { difficulty, totalTestCases, ...verdict } = await judge(data);
  await Model.updateOne(
    { _id: id, status: "pending" },
    { $set: { ...verdict, testCasesTotal: totalTestCases } }
  );
  return Model.findById(id);
}

const toPayload = (doc) => ({
  submissionId: doc._id,
  accepted: doc.status === "accepted",
  totalTestCases: doc.testCasesTotal,
  passedTestCases: doc.testCasesPassed,
  runtime: doc.runtime,
  memory: doc.memory,
  errorMessage: doc.errorMessage,
});

async function practice(data) {
  const { submissionId, userId, problemId } = data;
  const doc = await judgeAndStore(Submission, submissionId, data);
  if (!doc) return null;

  if (doc.status === "accepted") {
    await UserProblem.updateOne(
      { userId, problemId },
      { $setOnInsert: { userId, problemId, status: "accepted", difficulty: doc.difficulty } },
      { upsert: true }
    );
  }

  emit(`user-${userId}`, "submission_result", toPayload(doc));
  return { status: doc.status };
}

async function contest(data) {
  const { submissionId, userId, problemId, contestId } = data;
  const doc = await judgeAndStore(ContestSubmission, submissionId, data);
  if (!doc) return null;

  if (doc.status === "accepted") {
    // submittedAt is the time the user clicked submit, not the judging time
    await recordSolve({ contestId, userId, problemId, solvedAt: doc.submittedAt });
    emit(`contest-${contestId}`, "contest:leaderboard_update", await computeLeaderboard(contestId));
  }
  return { status: doc.status };
}

const getStats = (userId) =>
  DuelStats.findOneAndUpdate(
    { userId },
    { $setOnInsert: { userId } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

async function duel(data) {
  const { roomId, userId, code, language, submittedAt } = data;
  const room = await DuelRoom.findById(roomId);
  if (!room) throw new Error("Duel room not found");

  const verdict = await judge({ problemId: room.problemId, code, language });
  const { testCasesPassed, totalTestCases, runtime, memory, difficulty } = verdict;
  const accepted = verdict.status === "accepted";

  const isPlayer1 = room.player1.userId.toString() === userId;
  const me = isPlayer1 ? "player1" : "player2";
  const other = isPlayer1 ? "player2" : "player1";

  await DuelRoom.updateOne(
    { _id: roomId },
    {
      $set: {
        [`${me}.testCasesPassed`]: testCasesPassed,
        [`${me}.totalTestCases`]: totalTestCases,
        [`${me}.runtime`]: runtime,
        [`${me}.memory`]: memory,
        [`${me}.code`]: code,
        [`${me}.language`]: language,
        [`${me}.submittedAt`]: new Date(submittedAt),
      },
    }
  );

  emit(room.roomCode, "duel:progress", {
    userId,
    testCasesPassed,
    total: totalTestCases,
    percent: Math.round((testCasesPassed / totalTestCases) * 100),
    allPassed: accepted,
  });

  const result = { accepted, won: false, testCasesPassed, totalTestCases, runtime, memory };
  if (!accepted) return result;

  // Atomic: only one job can finish the room
  await DuelRoom.updateOne(
    { _id: roomId, status: "active" },
    {
      $set: {
        status: "finished",
        winnerId: userId,
        finishedAt: new Date(),
        [`${me}.status`]: "won",
        [`${other}.status`]: "lost",
      },
    }
  );

  const finished = await DuelRoom.findById(roomId);
  if (finished.winnerId?.toString() !== userId) return result;
  result.won = true;

  // Atomic flag, so a retried job can never apply ELO twice
  const claim = await DuelRoom.updateOne(
    { _id: roomId, ratingApplied: { $ne: true } },
    { $set: { ratingApplied: true } }
  );
  if (!claim.modifiedCount) return result;

  const loserId = finished[other].userId;
  const [winner, loser] = await Promise.all([getStats(userId), getStats(loserId)]);
  const elo = calculateElo(winner.rating, loser.rating, difficulty);

  winner.rating = elo.newWinnerRating;
  winner.bestRating = Math.max(winner.bestRating, elo.newWinnerRating);
  winner.wins += 1;
  winner.totalDuels += 1;
  winner.winStreak += 1;
  loser.rating = Math.max(0, elo.newLoserRating);
  loser.losses += 1;
  loser.totalDuels += 1;
  loser.winStreak = 0;
  await Promise.all([winner.save(), loser.save()]);

  emit(finished.roomCode, "duel:finished", {
    winnerId: userId,
    winnerGain: elo.winnerGain,
    loserLoss: elo.loserLoss,
    runtime,
    memory,
    testCasesPassed,
    totalTestCases,
    difficulty,
    kFactorUsed: elo.kFactorUsed,
  });

  return { ...result, ratingChange: `+${elo.winnerGain}`, newRating: elo.newWinnerRating };
}

// Called when all retries are used up
async function onFinalFailure(name, data) {
  if (name === "duel") return; // the client sees the failed job while polling

  const Model = name === "contest" ? ContestSubmission : Submission;
  await Model.updateOne(
    { _id: data.submissionId, status: "pending" },
    { $set: { status: "error", errorMessage: "Judge is unavailable. Please submit again." } }
  );
  if (name === "practice") {
    const doc = await Model.findById(data.submissionId);
    if (doc) emit(`user-${data.userId}`, "submission_result", toPayload(doc));
  }
}

module.exports = { practice, contest, duel, onFinalFailure };