const Problem = require("../models/problemschema");
const Submission = require("../models/Submission");
const mongoose = require("mongoose");
const {
  getCompilerId,
  normalizeLanguage,
  runTestCases,
  OnlineCompilerError,
} = require("../services/onlineCompiler");
const userProblem = require("../models/Userdetail");
const { buildFullCode } = require("./userproblem");
const { submissionQueue } = require("../queues/submissionQueue");

// ==========================================
// 🔥 STEP 3 UPDATED: ASYNC QUEUE SUBMISSION
// ==========================================
const submitCode = async (req, res) => {
  try {
    const userId = req.result._id;
    const problemId = req.params.id;
    const { code, language: rawLanguage } = req.body;

    if (!userId || !code || !problemId || !rawLanguage)
      return res.status(400).json({ message: "Some fields missing" });

    const language = normalizeLanguage(rawLanguage);
    console.info("[submission] API received request", {
      userId: String(userId),
      problemId: String(problemId),
      language,
    });
    try {
      getCompilerId(language);
    } catch {
      return res.status(400).json({ message: `Unsupported language: ${rawLanguage}` });
    }

    const problem = await Problem.findById(problemId);
    if (!problem) return res.status(404).json({ message: "Problem not found" });

    const driverEntry = problem.driverCode?.find(
      (d) => d.language.toLowerCase() === language.toLowerCase()
    );
    if (!driverEntry)
      return res.status(400).json({ message: `No driver code found for language: ${language}` });

    // 1. Database me Pending status ke saath submission banao
    const submittedResult = await Submission.create({
      userId,
      problemId,
      code,
      language,
      status: "pending",
      testCasesTotal: problem.hiddenTestCases.length,
      difficulty: problem.difficulty,
      problemTitle: problem.title,
    });
    console.info("[submission] pending document created", {
      submissionId: String(submittedResult._id),
      userId: String(userId),
      problemId: String(problemId),
    });

    // 2. Queue the job; if Redis is down, don't leave it "pending"
    try {
      const jobId = `practice-${submittedResult._id}`;
      const job = await submissionQueue.add(
        "practice",
        { submissionId: submittedResult._id, problemId, userId, code, language },
        { jobId }
      );
      console.info("[submission] execution job queued", {
        submissionId: String(submittedResult._id),
        jobId: job.id,
        queue: submissionQueue.name,
      });
    } catch (err) {
      console.error("[submission] failed to enqueue execution job", {
        submissionId: String(submittedResult._id),
        jobId: `practice-${submittedResult._id}`,
        error: err.message,
      });
      await Submission.updateOne(
        { _id: submittedResult._id },
        { $set: { status: "error", errorMessage: "Execution job could not be queued." } }
      );
      throw err;
    }

    // 3. Return immediately; execution stays in the worker.
    return res.status(202).json({
      message: "Code submitted and is being processed.",
      submissionId: submittedResult._id,
      status: "pending"
    });

  } catch (err) {
    res.status(500).json({ message: "Internal Server Error", error: err.message });
  }
};

const getSubmissionStatus = async (req, res) => {
  const { submissionId } = req.params;
  if (!mongoose.isValidObjectId(submissionId)) {
    return res.status(400).json({ message: "Invalid submission ID." });
  }

  try {
    const submission = await Submission.findOne({
      _id: submissionId,
      userId: req.result._id,
    })
      .select("_id status testCasesTotal testCasesPassed runtime memory errorMessage")
      .lean();

    if (!submission) {
      return res.status(404).json({ message: "Submission not found." });
    }

    if (submission.status !== "pending") {
      console.info("[submission] terminal status returned to owner", {
        submissionId: String(submission._id),
        userId: String(req.result._id),
        status: submission.status,
      });
    }

    return res.status(200).json({
      submissionId: String(submission._id),
      status: submission.status,
      accepted: submission.status === "accepted",
      totalTestCases: submission.testCasesTotal,
      passedTestCases: submission.testCasesPassed,
      runtime: submission.runtime,
      memory: submission.memory,
      errorMessage: submission.errorMessage,
    });
  } catch (err) {
    console.error("[submission] status lookup failed", {
      submissionId,
      userId: String(req.result._id),
      error: err.message,
    });
    return res.status(500).json({ message: "Failed to retrieve submission status." });
  }
};

// ==========================================
// BAAKI FUNCTIONS (Unchanged)
// ==========================================

const Solvedprovlembyuser = async (req, res) => {
  try {
    const userId = req.result._id;
    const problemId = req.params.id;
    const submissions = await Submission.find({ userId, problemId });
    res.send(submissions);
  } catch (err) {
    res.send("Error " + err.message);
  }
};

const solveduniqueproblem = async (req, res) => {
  try {
    const userId = req.result._id;
    const userProblems = await userProblem.find({ userId })
      .select("problemId")
      .populate({
        path: "problemId",
        select: "_id title"
      })
      .lean();
    res.send(userProblems);
  } catch (error) {
    console.error("Error fetching problems by user:", error);
    res.status(500).json({
      message: "Failed to fetch problems",
      error: error.message,
    });
  }
};

const userstate = async (req, res) => {
  try {
    const userId = req.result._id;
    const stats = await userProblem.aggregate([
      {
        $match: {
          userId,
          status: "accepted"
        }
      },
      {
        $group: {
          _id: "$problemId",
          difficulty: { $first: "$difficulty" }
        }
      },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          easy: {
            $sum: { $cond: [{ $eq: ["$difficulty", "easy"] }, 1, 0] }
          },
          medium: {
            $sum: { $cond: [{ $eq: ["$difficulty", "medium"] }, 1, 0] }
          },
          hard: {
            $sum: { $cond: [{ $eq: ["$difficulty", "hard"] }, 1, 0] }
          }
        }
      }
    ]);

    const userStats = stats[0] || { total: 0, easy: 0, medium: 0, hard: 0 };

    const betterUsers = await userProblem.aggregate([
      { $match: { status: "accepted" } },
      {
        $group: {
          _id: { userId: "$userId", problemId: "$problemId" }
        }
      },
      {
        $group: {
          _id: "$_id.userId",
          solvedCount: { $sum: 1 }
        }
      },
      { $match: { solvedCount: { $gt: userStats.total } } },
      { $count: "count" }
    ]);

    const rank = (betterUsers[0]?.count || 0) + 1;

    return res.status(200).json({
      total: userStats.total,
      easy: userStats.easy,
      medium: userStats.medium,
      hard: userStats.hard,
      rank,
    });
  } catch (error) {
    console.error("Error fetching user stats:", error);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

const runCode = async (req, res) => {
  const problemId = req.params.id;
  const userId = req.result?._id;

  try {
    const { code, language: rawLanguage } = req.body || {};
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication is required.",
        errorCode: "AUTHENTICATION_REQUIRED",
      });
    }
    if (!mongoose.isValidObjectId(problemId)) {
      return res.status(400).json({
        success: false,
        message: "Problem ID is invalid.",
        errorCode: "INVALID_PROBLEM_ID",
      });
    }
    if (typeof code !== "string" || !code.trim()) {
      return res.status(400).json({
        success: false,
        message: "Source code is required.",
        errorCode: "INVALID_SOURCE_CODE",
      });
    }
    if (typeof rawLanguage !== "string" || !rawLanguage.trim()) {
      return res.status(400).json({
        success: false,
        message: "Language is required.",
        errorCode: "MISSING_LANGUAGE",
      });
    }

    const language = normalizeLanguage(rawLanguage);
    try {
      getCompilerId(language);
    } catch {
      return res.status(400).json({
        success: false,
        message: "The selected language is not supported.",
        errorCode: "UNSUPPORTED_LANGUAGE",
      });
    }

    const problem = await Problem.findById(problemId);
    if (!problem) {
      return res.status(404).json({
        success: false,
        message: "Problem not found.",
        errorCode: "PROBLEM_NOT_FOUND",
      });
    }

    const driverEntry = problem.driverCode?.find(
      (d) => typeof d.language === "string" && d.language.toLowerCase() === language
    );
    if (!driverEntry || typeof driverEntry.code !== "string") {
      return res.status(422).json({
        success: false,
        message: "Problem is not configured for the selected language.",
        errorCode: "PROBLEM_CONFIGURATION_ERROR",
      });
    }
    if (!Array.isArray(problem.visibleTestCases) || problem.visibleTestCases.length === 0 ||
      problem.visibleTestCases.some((testCase) =>
        typeof testCase?.input !== "string" || typeof testCase?.output !== "string"
      )) {
      return res.status(422).json({
        success: false,
        message: "Problem has no valid visible test cases.",
        errorCode: "TEST_CASES_UNAVAILABLE",
      });
    }

    const fullCode = buildFullCode(code, driverEntry.code, language);
    const testResult = await runTestCases({
      code: fullCode,
      language,
      testCases: problem.visibleTestCases,
    });
    const testCasesPassed = testResult.filter((test) => test.passed).length;
    const failedTest = testResult.find((test) => !test.passed);
    const errorMessage = failedTest?.errorMessage || null;

    return res.status(200).json({
      success: !failedTest,
      testCases: testResult.map((test) => ({
        stdin: test.input,
        expected_output: test.expectedOutput,
        stdout: test.output,
        stderr: test.stderr,
        error_message: test.errorMessage,
        status: test.status,
        passed: test.passed,
        time: test.time,
        memory: test.memory,
        time_limit: test.timeLimit,
        memory_limit: test.memoryLimit,
      })),
      testCasesPassed,
      totalTestCases: testResult.length,
      runtime: testResult.reduce((sum, test) => sum + test.time, 0),
      memory: testResult.reduce((max, test) => Math.max(max, test.memory), 0),
      errorMessage,
      error: errorMessage,
    });

  } catch (err) {
    if (err instanceof OnlineCompilerError) {
      console.error("Code execution provider error:", {
        problemId,
        userId: userId?.toString(),
        errorCode: err.errorCode,
        message: err.message,
      });
      return res.status(err.statusCode).json({
        success: false,
        message: err.message,
        errorCode: err.errorCode,
      });
    }

    console.error("Code execution failed:", {
      problemId,
      userId: userId?.toString(),
      error: err.message,
      errorCode: err.code,
      stack: err.stack,
    });
    return res.status(500).json({
      success: false,
      message: "Code execution failed.",
      errorCode: "INTERNAL_SERVER_ERROR",
    });
  }
};

const userrank = async (req, res) => {
  try {
    const userId = req.result._id;
    const currentUserStats = await userProblem.countDocuments({ userId });

    const higherUsers = await userProblem.aggregate([
      {
        $group: {
          _id: "$userId",
          totalSolved: { $sum: 1 }
        }
      },
      { $match: { totalSolved: { $gt: currentUserStats } } },
      { $count: "rank" }
    ]);

    const rank = (higherUsers[0]?.rank || 0) + 1;
    res.send({ rank });
  } catch (err) {
    res.status(500).json({ message: "Error", error: err.message });
  }
};

const streak = async (req, res) => {
  try {
    const userId = req.result._id;

    const solvedDates = await userProblem.aggregate([
      { $match: { userId, status: "accepted" } },
      {
        $project: {
          solvedDate: {
            $dateToString: { format: "%Y-%m-%d", date: "$createdAt" }
          }
        }
      },
      { $group: { _id: "$solvedDate" } },
      { $sort: { _id: -1 } }
    ]);

    if (!solvedDates.length) {
      return res.status(200).json({ streak: 0 });
    }

    const dates = solvedDates.map((item) => item._id);

    let expectedDate = new Date();
    expectedDate.setUTCHours(0, 0, 0, 0);

    let currentStreak = 0;

    for (const dateStr of dates) {
      const solvedDate = new Date(dateStr + "T00:00:00.000Z");
      if (solvedDate.getTime() === expectedDate.getTime()) {
        currentStreak++;
        expectedDate.setUTCDate(expectedDate.getUTCDate() - 1);
      } else if (solvedDate.getTime() > expectedDate.getTime()) {
        continue;
      } else {
        break;
      }
    }

    return res.status(200).json({ streak: currentStreak });

  } catch (error) {
    console.error("Error calculating streak:", error);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

module.exports = {
  submitCode,
  getSubmissionStatus,
  Solvedprovlembyuser,
  userstate,
  runCode,
  userrank,
  streak,
  solveduniqueproblem
};