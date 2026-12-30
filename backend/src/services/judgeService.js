const Problem = require("../models/problemschema");
const { normalizeLanguage, runTestCases } = require("./onlineCompiler");
const { buildFullCode } = require("../controller/userproblem");

// Runs one solution against all hidden test cases.
// Throws on infrastructure errors, so that BullMQ retries the job.
async function judge({ problemId, code, language, job }) {
  const problem = await Problem.findById(problemId);
  if (!problem) throw new Error("Problem not found");

  const normalizedLanguage = normalizeLanguage(language);
  const driver = problem.driverCode?.find(
    (d) => normalizeLanguage(d.language) === normalizedLanguage
  );
  if (!driver) throw new Error(`No driver code for language: ${language}`);

  const fullCode = buildFullCode(code, driver.code, normalizedLanguage);
  const results = await runTestCases({
    code: fullCode,
    language: normalizedLanguage,
    testCases: problem.hiddenTestCases,
    job,
    includeOutput: false,
  });
  const passed = results.filter((result) => result.passed);
  const failed = results.find((result) => !result.passed);

  return {
    status: !failed ? "accepted" : failed.status === "wrong_answer" ? "wrong" : "error",
    errorMessage: failed?.errorMessage || null,
    testCasesPassed: passed.length,
    totalTestCases: problem.hiddenTestCases.length,
    runtime: results.reduce((sum, result) => sum + result.time, 0),
    memory: results.reduce((max, result) => Math.max(max, result.memory), 0),
    difficulty: problem.difficulty,
  };
}

module.exports = { judge };