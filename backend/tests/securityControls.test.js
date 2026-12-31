const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");

const sourcePath = (file) => path.join(__dirname, "..", "src", file);
const mockModule = (file, exports) => {
  const resolved = require.resolve(sourcePath(file));
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};
const response = () => ({
  statusCode: 200,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(data) {
    this.data = data;
    return this;
  },
  send(data) {
    this.data = data;
    return this;
  },
});

let aggregatePipeline;
let selectedProblemFields;
let problemUpdate;
const storedProblem = {
  _id: "problem-1",
  title: "Two Sum",
  description: "Find a pair.",
  difficulty: "easy",
  tags: "array",
  visibleTestCases: [{ input: "1 2", output: "3" }],
  startCode: [{ language: "javascript", initialCode: "" }],
  hiddenTestCases: [{ input: "secret", output: "secret-answer" }],
  referenceSolution: [{ language: "javascript", completeCode: "secret-solution" }],
};
const Problem = {
  aggregate: async (pipeline) => {
    aggregatePipeline = pipeline;
    const projection = pipeline.find((stage) => stage.$project)?.$project || {};
    return [Object.fromEntries(
      Object.keys(projection)
        .filter((field) => projection[field] === 1)
        .map((field) => [field, storedProblem[field]])
    )];
  },
  findById: () => ({
    select(fields) {
      selectedProblemFields = fields;
      return this;
    },
    lean: async () => ({
      _id: storedProblem._id,
      title: storedProblem.title,
      description: storedProblem.description,
      difficulty: storedProblem.difficulty,
      tags: storedProblem.tags,
      visibleTestCases: storedProblem.visibleTestCases,
      startCode: storedProblem.startCode,
    }),
  }),
  findByIdAndUpdate: async (...args) => {
    problemUpdate = args;
    return { ...storedProblem };
  },
};
mockModule("models/problemschema", Problem);
mockModule("models/solutionvideo", { findOne: async () => null });
mockModule("controller/userproblem", { buildFullCode: (code) => code });
mockModule("services/onlineCompiler", {
  getCompilerId: () => "javascript",
  normalizeLanguage: (language) => language,
  runTestCases: async () => [],
});

const updateController = require(sourcePath("controller/update"));

test("problem search and detail use public-only problem projections", async () => {
  const searchResponse = response();
  await updateController.problemsearch({
    query: { difficulty: "easy" },
  }, searchResponse);

  assert.equal(searchResponse.statusCode, 200);
  assert.deepEqual(searchResponse.data[0], {
    _id: "problem-1",
    title: "Two Sum",
    description: "Find a pair.",
    difficulty: "easy",
    tags: "array",
    visibleTestCases: storedProblem.visibleTestCases,
    startCode: storedProblem.startCode,
  });
  assert.equal("hiddenTestCases" in searchResponse.data[0], false);
  assert.equal("referenceSolution" in searchResponse.data[0], false);
  assert.deepEqual(
    aggregatePipeline[aggregatePipeline.length - 1].$project,
    {
      _id: 1,
      title: 1,
      description: 1,
      difficulty: 1,
      tags: 1,
      visibleTestCases: 1,
      startCode: 1,
    }
  );

  const detailResponse = response();
  await updateController.getProblemById({
    params: { id: "problem-1" },
    result: { _id: "student-1", role: "User" },
  }, detailResponse);
  assert.equal(selectedProblemFields.includes("hiddenTestCases"), false);
  assert.equal(selectedProblemFields.includes("referenceSolution"), false);
  assert.equal("hiddenTestCases" in detailResponse.data, false);
  assert.equal("referenceSolution" in detailResponse.data, false);
});

test("problem updates reject ownership and other mass-assigned fields", async () => {
  problemUpdate = undefined;
  const res = response();
  await updateController.updateproblem({
    params: { id: "problem-1" },
    body: { title: "Changed", problemCreator: "attacker" },
  }, res);

  assert.equal(res.statusCode, 400);
  assert.equal(problemUpdate, undefined);
});

let duelRoom;
let leaderboardPopulateFields;
const duelRoomQuery = () => ({
    populate() {
      return this;
    },
    then(resolve, reject) {
      return Promise.resolve(duelRoom).then(resolve, reject);
    },
  });
const DuelRoom = {
  findById: duelRoomQuery,
  findOne: duelRoomQuery,
};
const leaderboardEntry = {
  _id: "stats-1",
  rating: 1200,
  userId: { _id: "player-1", firstName: "Ada", profileImage: "/avatar.png" },
  toObject() {
    return { ...this };
  },
};
const DuelStats = {
  find: () => ({
    sort() {
      return this;
    },
    limit() {
      return this;
    },
    populate(_path, fields) {
      leaderboardPopulateFields = fields;
      return this;
    },
    then(resolve, reject) {
      return Promise.resolve([leaderboardEntry]).then(resolve, reject);
    },
  }),
};
mockModule("models/DuelRoom", DuelRoom);
mockModule("models/DuelStats", DuelStats);
mockModule("queues/submissionQueue", { submissionQueue: {} });
const duelController = require(sourcePath("controller/duelController"));

test("duel leaderboard exposes only public user fields", async () => {
  const res = response();
  await duelController.getDuelLeaderboard({}, res);

  assert.equal(leaderboardPopulateFields, "firstName profileImage");
  assert.equal(res.data[0].rank, 1);
  assert.equal("emailId" in res.data[0].userId, false);
});

test("duel replay is restricted to players and spectator room responses hide code", async () => {
  duelRoom = {
    _id: "room-1",
    status: "finished",
    problemId: { title: "Two Sum" },
    player1: { userId: { _id: "player-1", firstName: "Ada" }, code: "private-a" },
    player2: { userId: { _id: "player-2", firstName: "Lin" }, code: "private-b" },
    toObject() {
      return { ...this, player1: { ...this.player1 }, player2: { ...this.player2 } };
    },
  };
  const outsiderReplay = response();
  await duelController.getDuelReplay({
    params: { roomId: "room-1" },
    result: { _id: "outsider" },
  }, outsiderReplay);
  assert.equal(outsiderReplay.statusCode, 403);

  const participantReplay = response();
  await duelController.getDuelReplay({
    params: { roomId: "room-1" },
    result: { _id: "player-1" },
  }, participantReplay);
  assert.equal(participantReplay.statusCode, 200);

  const spectatorRoom = response();
  await duelController.getDuelRoom({
    params: { roomCode: "ABC123" },
    result: { _id: "outsider" },
  }, spectatorRoom);
  assert.equal("code" in spectatorRoom.data.player1, false);
  assert.equal("code" in spectatorRoom.data.player2, false);
});

let contestParticipants;
let contestUpdateCall;
const Contest = {
  findByIdAndUpdate: async (...args) => {
    contestUpdateCall = args;
    return { participants: contestParticipants };
  },
};
mockModule("models/Contest", Contest);
mockModule("models/ContestSubmission", {});
mockModule("models/Contestrank", {
  findOneAndUpdate: async () => ({}),
});
mockModule("services/leaderboard", { computeLeaderboard: async () => [] });
mockModule("queues/submissionQueue", { submissionQueue: {} });
mockModule("middleware/collegeContestScope", require(sourcePath("middleware/collegeContestScope")));
const contestController = require(sourcePath("controller/Contestcontroller"));
const collegeContestScope = require(sourcePath("middleware/collegeContestScope"));

test("same-college registration succeeds; different or missing membership is denied", async () => {
  const contest = {
    _id: "contest-1",
    collegeId: "college-1",
    isPublic: true,
    endTime: new Date(Date.now() + 60_000),
    participants: [],
  };
  contestParticipants = ["student-1"];
  let allowed = false;
  const sameCollegeResponse = response();
  await collegeContestScope({
    contest,
    result: { _id: "student-1", collegeId: "college-1", role: "User" },
  }, sameCollegeResponse, () => {
    allowed = true;
  });
  assert.equal(allowed, true);
  await contestController.registerForContest({
    contest,
    result: { _id: "student-1", collegeId: "college-1", role: "User" },
  }, sameCollegeResponse);
  assert.equal(sameCollegeResponse.statusCode, 200);
  assert.deepEqual(contestUpdateCall[1], { $addToSet: { participants: "student-1" } });

  for (const collegeId of ["college-2", undefined]) {
    let handlerCalled = false;
    const deniedResponse = response();
    collegeContestScope({
      contest,
      result: { _id: "student-2", collegeId, role: "User" },
    }, deniedResponse, () => {
      handlerCalled = true;
    });
    assert.equal(deniedResponse.statusCode, 403);
    assert.equal(handlerCalled, false);
  }
});

const College = {
  findByIdAndUpdate: async (_id, updates) => ({ _id, ...updates }),
};
mockModule("models/collagescheam", College);
mockModule("models/Userschema", {});
mockModule("models/Submission", {});
mockModule("models/Userdetail", {});
mockModule("config/redis", {});
mockModule("controller/auth", {
  createAccount: async () => ({}),
  publicUser: () => ({}),
  normalizeEmail: (email) => email,
});
mockModule("models/collegeRequest", {});
mockModule("utils/mailer", {});
const { updateCollege } = require(sourcePath("controller/collageauth"));

test("college admins may update profile fields but not plan or activation", async () => {
  const profileResponse = response();
  await updateCollege({
    params: { collegeId: "college-1" },
    body: { Collage_name: "New Name" },
    result: { role: "CollageAdmin" },
  }, profileResponse);
  assert.equal(profileResponse.statusCode, 200);
  assert.deepEqual(profileResponse.data.college, { _id: "college-1", Collage_name: "New Name" });

  for (const field of ["plan", "isActive"]) {
    const deniedResponse = response();
    await updateCollege({
      params: { collegeId: "college-1" },
      body: { [field]: field === "plan" ? "Enterprise" : false },
      result: { role: "CollageAdmin" },
    }, deniedResponse);
    assert.equal(deniedResponse.statusCode, 403);
  }

  const platformResponse = response();
  await updateCollege({
    params: { collegeId: "college-1" },
    body: { plan: "Pro", isActive: false },
    result: { role: "Admin" },
  }, platformResponse);
  assert.equal(platformResponse.statusCode, 200);
  assert.equal(platformResponse.data.college.plan, "Pro");
  assert.equal(platformResponse.data.college.isActive, false);
});
