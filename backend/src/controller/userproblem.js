const { getCompilerId, normalizeLanguage, runTestCases } = require("../services/onlineCompiler");
const Problem = require("../models/problemschema");

// ✅ Shared wrapper utility
const buildFullCode = (userCode, driverCode, language) => {
  switch (language.toLowerCase()) {
    case "javascript":
      return `${userCode}\n\n${driverCode}`;

    case "c++":
    case "cpp":
      return `#include <bits/stdc++.h>\nusing namespace std;\n\n${userCode}\n\n${driverCode}`;

    case "java":
      // userCode = just the method(s) (e.g. "static int firstOdd(...) { ... }")
      // driverCode = just the statements that go inside main(), NOT a full class
      return `import java.util.Scanner;\n\npublic class Main {\n    ${userCode}\n\n    public static void main(String[] args) {\n        ${driverCode}\n    }\n}`;

    case "python":
    case "python3":
      // No braces/includes needed — but userCode must sit at column 0
      // since driverCode is appended directly below it.
      return `${userCode}\n\n${driverCode}`;

    default:
      throw new Error(`Unsupported language: ${language}`);
  }
};

const createProblem = async (req, res) => {
  const {
    title,
    description,
    difficulty,
    tags,
    visibleTestCases,
    hiddenTestCases,
    startCode,
    driverCode,
    referenceSolution
  } = req.body;
  
  try {
    // Validate reference solution using driverCode wrapping
    for (const { language, completeCode, solutionCode } of referenceSolution) {
      const normalizedLanguage = normalizeLanguage(language);
      getCompilerId(normalizedLanguage);

      let finalCode;

      if (solutionCode) {
        // ✅ New style: wrap function + driver
        const driver = driverCode?.find(
          (d) => normalizeLanguage(d.language) === normalizedLanguage
        );
        if (!driver) {
          return res.status(400).json({
            message: `No driverCode found for language: ${language}`
          });
        }
        finalCode = buildFullCode(solutionCode, driver.code, normalizedLanguage);
      } else {
        // Backward compatible: completeCode is the full code already
        finalCode = completeCode;
      }

      const testResult = await runTestCases({
        code: finalCode,
        language: normalizedLanguage,
        testCases: visibleTestCases,
      });

      for (const [index, test] of testResult.entries()) {
        if (!test.passed) {
          return res.status(400).json({
            message: `Reference solution failed for language: ${language}`,
            details: {
              testCase: index + 1,
              status: test.status,
              errorMessage: test.errorMessage,
              output: test.output,
            }
          });
        }
      }
    }

    const existing = await Problem.findOne({ title });
    if (existing) {
      return res.status(409).json({ message: "Problem already exists" });
    }

    const allHiddenTestCases = [...visibleTestCases, ...hiddenTestCases];

    await Problem.create({
      title,
      description,
      difficulty,
      tags,
      visibleTestCases,
      hiddenTestCases: allHiddenTestCases,
      startCode,
      driverCode,
      referenceSolution,
      problemCreator: req.result._id
    });

    res.status(201).json({ message: "Problem saved successfully" });

  } catch (err) {
    console.error("createProblem error:", err);
    res.status(500).json({ message: err.message });
  }
};

module.exports = { createProblem, buildFullCode };