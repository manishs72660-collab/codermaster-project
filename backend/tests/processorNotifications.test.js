const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");

const sourcePath = (file) => path.join(__dirname, "..", "src", file);
const mockModule = (file, exports) => {
  const resolved = require.resolve(sourcePath(file));
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};

const submission = {
  _id: "submission-1",
  status: "pending",
  difficulty: "easy",
  testCasesTotal: 2,
};
const Submission = {
  async findById() {
    return submission;
  },
  async updateOne(query, update) {
    Object.assign(submission, update.$set);
    return { modifiedCount: 1 };
  },
};

mockModule("models/Submission", Submission);
mockModule("models/ContestSubmission", {});
mockModule("models/Userdetail", { updateOne: async () => ({ modifiedCount: 1 }) });
mockModule("models/DuelRoom", {});
mockModule("models/DuelStats", {});
mockModule("services/judgeService", {
  judge: async () => ({
    status: "accepted",
    errorMessage: null,
    testCasesPassed: 2,
    totalTestCases: 2,
    runtime: 0.1,
    memory: 512,
    difficulty: "easy",
  }),
});
mockModule("services/leaderboard", {});
mockModule("services/realtime", {
  emit() {
    throw new Error("Redis publisher unavailable");
  },
});

const { practice } = require(sourcePath("services/processors"));

test("keeps persisted verdict when Socket.IO publish throws", async () => {
  const result = await practice(
    { submissionId: submission._id, userId: "user-1", problemId: "problem-1" },
    { id: "practice-submission-1", name: "practice" }
  );

  assert.deepEqual(result, { status: "accepted" });
  assert.equal(submission.status, "accepted");
  assert.equal(submission.testCasesPassed, 2);
  assert.equal(submission.testCasesTotal, 2);
});
