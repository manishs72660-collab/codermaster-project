const axios = require('axios');

const BASE_URL = "https://ce.judge0.com";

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

const submitBatch = async (submissions) => {
  const options = {
    method: 'POST',
    url: `${BASE_URL}/submissions/batch`,
    params: { base64_encoded: 'false' },
    headers: { 'Content-Type': 'application/json' },
    data: { submissions }
  };
  const response = await axios.request(options);
  return response.data;
};

const waiting = (ms) => new Promise(resolve => setTimeout(resolve, ms));

const submitToken = async (resultToken) => {
  const options = {
    method: 'GET',
    url: `${BASE_URL}/submissions/batch`,
    params: {
      tokens: resultToken.join(","),
      base64_encoded: 'false',
      fields: '*'
    }
  };

  while (true) {
    const response = await axios.request(options);
    const result = response.data;
    const isResultObtained = result.submissions.every((r) => r.status_id > 2);
    if (isResultObtained) return result.submissions;
    await waiting(1000);
  }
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