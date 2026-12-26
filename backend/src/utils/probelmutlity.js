const axios = require("axios");

const BASE_URL = process.env.JUDGE0_URL || "https://ce.judge0.com";
const BATCH_LIMIT = 20;       // Judge0 CE default max batch size
const REQUEST_TIMEOUT = 15000;
const MAX_POLLS = 30;         // about 30s, then fail so the job can retry

const getLanguageById = (lang) => {
  const language = {
    "c++": 54,
    "java": 62,
    "javascript": 63,
    "python": 71   // Python 3.8.1 (Judge0 CE)
  };
  const id = language[lang.toLowerCase()];
  if (!id) throw new Error(`Unsupported language: ${lang}`);
  return id;
};

const chunk = (items, size) => {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

const submitBatch = async (submissions) => {
  const results = [];
  for (const part of chunk(submissions, BATCH_LIMIT)) {
    const response = await axios.post(
      `${BASE_URL}/submissions/batch`,
      { submissions: part },
      { params: { base64_encoded: "false" }, timeout: REQUEST_TIMEOUT }
    );
    results.push(...response.data);
  }
  return results;
};

const waiting = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const pollBatch = async (tokens) => {
  for (let attempt = 0; attempt < MAX_POLLS; attempt++) {
    const response = await axios.get(`${BASE_URL}/submissions/batch`, {
      params: { tokens: tokens.join(","), base64_encoded: "false", fields: "*" },
      timeout: REQUEST_TIMEOUT,
    });
    const { submissions } = response.data;
    if (submissions.every((r) => r.status_id > 2)) return submissions;
    await waiting(1000);
  }
  throw new Error("Judge0 timed out");
};

const submitToken = async (tokens) => {
  const results = [];
  for (const part of chunk(tokens, BATCH_LIMIT)) {
    results.push(...(await pollBatch(part)));
  }
  return results;
};

// Judge0 status ids: 3 = Accepted, 4 = Wrong Answer, 5 = TLE,
// 6 = Compilation Error, 7+ = runtime/internal errors.
// The first failing test case decides the verdict.
const getVerdict = (testResult) => {
  const failed = testResult.find((t) => t.status_id !== 3);
  if (!failed) return { status: "accepted", errorMessage: null };
  return {
    status: failed.status_id === 4 ? "wrong" : "error",
    errorMessage:
      failed.stderr || failed.compile_output || failed.status?.description || null,
  };
};

module.exports = { getLanguageById, submitBatch, submitToken, getVerdict };