const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");

const sourcePath = (file) => path.join(__dirname, "..", "src", file);
const mockModule = (file, exports) => {
  const resolved = require.resolve(sourcePath(file));
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};

const submissionId = "64b000000000000000000001";
const ownerId = "user-1";
let storedSubmission;
let lastQuery;
let queuedJob;

mockModule("models/problemschema", {
  findById: async () => ({
    driverCode: [{ language: "javascript", code: "driver()" }],
    hiddenTestCases: [{ input: "input", output: "output" }],
    difficulty: "easy",
    title: "Test problem",
  }),
});
mockModule("models/Submission", {
  create: async (data) => {
    storedSubmission = { _id: submissionId, ...data };
    return storedSubmission;
  },
  updateOne: async (query, update) => {
    Object.assign(storedSubmission, update.$set);
    return { modifiedCount: 1 };
  },
  findOne(query) {
    lastQuery = query;
    return {
      select(fields) {
        assert.equal(fields, "_id status testCasesTotal testCasesPassed runtime memory errorMessage");
        return this;
      },
      lean: async () => (
        String(query.userId) === ownerId ? storedSubmission : null
      ),
    };
  },
});
mockModule("models/Userdetail", {});
mockModule("controller/userproblem", { buildFullCode: (code, driver) => `${code}:${driver}` });
mockModule("queues/submissionQueue", {
  submissionQueue: {
    name: "code-submission",
    add: async (name, data, options) => {
      queuedJob = { name, data, options };
      return { id: options.jobId };
    },
  },
});

const { submitCode, getSubmissionStatus } = require(sourcePath("controller/submit"));

const callSubmit = async () => {
  const response = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.data = data;
      return this;
    },
  };
  await submitCode({
    params: { id: "64b000000000000000000002" },
    body: { code: "solution()", language: "javascript" },
    result: { _id: ownerId },
  }, response);
  return response;
};

const callStatus = async ({ id = submissionId, userId = ownerId } = {}) => {
  const response = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.data = data;
      return this;
    },
  };
  await getSubmissionStatus({
    params: { submissionId: id },
    result: { _id: userId },
  }, response);
  return response;
};

test("returns a user's final verdict without exposing source code", async () => {
  storedSubmission = {
    _id: submissionId,
    status: "accepted",
    testCasesTotal: 4,
    testCasesPassed: 4,
    runtime: 0.12,
    memory: 1024,
    errorMessage: "",
    code: "private source",
  };

  const response = await callStatus();
  assert.equal(response.statusCode, 200);
  assert.deepEqual(lastQuery, { _id: submissionId, userId: ownerId });
  assert.deepEqual(response.data, {
    submissionId,
    status: "accepted",
    accepted: true,
    totalTestCases: 4,
    passedTestCases: 4,
    runtime: 0.12,
    memory: 1024,
    errorMessage: "",
  });
  assert.equal("code" in response.data, false);
});

test("queues the correct idempotent practice job and preserves the pending response", async () => {
  const response = await callSubmit();

  assert.equal(response.statusCode, 202);
  assert.deepEqual(response.data, {
    message: "Code submitted and is being processed.",
    submissionId,
    status: "pending",
  });
  assert.equal(queuedJob.name, "practice");
  assert.equal(queuedJob.options.jobId, `practice-${submissionId}`);
  assert.equal(String(queuedJob.data.submissionId), submissionId);
  assert.equal(queuedJob.data.userId, ownerId);
  assert.equal(queuedJob.data.language, "javascript");
});

test("does not reveal another user's submission", async () => {
  storedSubmission = { _id: submissionId, status: "accepted" };
  const response = await callStatus({ userId: "user-2" });
  assert.equal(response.statusCode, 404);
  assert.deepEqual(response.data, { message: "Submission not found." });
});

test("rejects malformed submission IDs", async () => {
  const response = await callStatus({ id: "not-an-object-id" });
  assert.equal(response.statusCode, 400);
  assert.deepEqual(response.data, { message: "Invalid submission ID." });
});
