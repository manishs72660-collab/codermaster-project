const Problem = require("../models/problemschema");
const { getLanguageById, submitBatch, submitToken, getVerdict } = require("../utils/probelmutlity");
const { buildFullCode } = require("../controller/userproblem");

// Runs one solution against all hidden test cases.
// Throws on infrastructure errors, so that BullMQ retries the job.
async function judge({ problemId, code, language }) {
  const problem = await Problem.findById(problemId);
  if (!problem) throw new Error("Problem not found");

  const driver = problem.driverCode?.find(
    (d) => d.language.toLowerCase() === language.toLowerCase()
  );
  if (!driver) throw new Error(`No driver code for language: ${language}`);

  const fullCode = buildFullCode(code, driver.code, language);
  const languageId = getLanguageById(language);

  const submitted = await submitBatch(
    problem.hiddenTestCases.map((tc) => ({
      source_code: fullCode,
      language_id: languageId,
      stdin: tc.input,
      expected_output: tc.output.trim(),
    }))
  );
  const results = await submitToken(submitted.map((s) => s.token));

  // 13 = Judge0 internal error: not the user's fault, so retry
  if (results.some((r) => r.status_id === 13)) throw new Error("Judge0 internal error");

  const passed = results.filter((r) => r.status_id === 3);

  return {
    ...getVerdict(results),
    testCasesPassed: passed.length,
    totalTestCases: problem.hiddenTestCases.length,
    runtime: passed.reduce((sum, r) => sum + parseFloat(r.time || 0), 0),
    memory: passed.reduce((max, r) => Math.max(max, r.memory || 0), 0),
    difficulty: problem.difficulty,
  };
}

module.exports = { judge };