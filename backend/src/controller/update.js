const { getCompilerId, normalizeLanguage, runTestCases } = require("../services/onlineCompiler");
const Problem = require("../models/problemschema");
const SolutionVideo = require("../models/solutionvideo");
const { buildFullCode } = require("./userproblem"); // adjust path/filename to match your actual file

const updateproblem = async (req, res) => {
  const { id } = req.params;
  try {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
      return res.status(400).json({ message: "A problem update object is required" });
    }

    const {
      title, description, difficulty, tags,
      visibleTestCases, hiddenTestCases, startCode,
      driverCode, referenceSolution,
    } = req.body;

    if (!id) {
      return res.status(400).send("Missing ID Field");
    }

    const allowedFields = [
      "title", "description", "difficulty", "tags", "visibleTestCases",
      "hiddenTestCases", "startCode", "driverCode", "referenceSolution",
    ];
    const unexpectedFields = Object.keys(req.body).filter(
      (field) => !allowedFields.includes(field)
    );
    if (unexpectedFields.length) {
      return res.status(400).json({ message: "Unsupported problem fields", fields: unexpectedFields });
    }

    const DsaProblem = await Problem.findById(id);
    if (!DsaProblem) {
      return res.status(404).send("ID is not persent in server");
    }

    if (referenceSolution !== undefined && !Array.isArray(referenceSolution)) {
      return res.status(400).json({ message: "referenceSolution must be an array" });
    }

    const testCasesToValidate = visibleTestCases ?? DsaProblem.visibleTestCases;
    const driverCodeToUse = driverCode ?? DsaProblem.driverCode;
    if (referenceSolution?.length && (!Array.isArray(testCasesToValidate) || !testCasesToValidate.length)) {
      return res.status(400).json({ message: "Visible test cases are required to validate reference solutions" });
    }

    for (const { language, completeCode, solutionCode } of referenceSolution || []) {

      const normalizedLanguage = normalizeLanguage(language);
      getCompilerId(normalizedLanguage);

      let finalCode;

      if (solutionCode) {
        // New style: wrap function + driver, same as createProblem
        const driver = driverCodeToUse?.find(
          (d) => normalizeLanguage(d.language) === normalizedLanguage
        );
        if (!driver) {
          return res.status(400).json({
            message: `No driverCode found for language: ${language}`
          });
        }
        finalCode = buildFullCode(solutionCode, driver.code, normalizedLanguage);
      } else {
        // Backward compatible: completeCode is already the full code
        finalCode = completeCode;
      }

      const testResult = await runTestCases({
        code: finalCode,
        language: normalizedLanguage,
        testCases: testCasesToValidate,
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

    const updates = Object.fromEntries(
      allowedFields
        .filter((field) => req.body[field] !== undefined)
        .map((field) => [field, req.body[field]])
    );
    const newProblem = await Problem.findByIdAndUpdate(id, updates, { runValidators: true, new: true });
    res.status(200).send(newProblem);
  }
  catch (err) {
    console.error("Update error:", err);
    res.status(500).send("Error: " + err);
  }
}

const deleteproblem = async (req, res) => {
  const { id } = req.params;
  try {

    if (!id)
      return res.status(400).send("ID is Missing");

    const deletedProblem = await Problem.findByIdAndDelete(id);

    if (!deletedProblem)
      return res.status(404).send("Problem is Missing");

    res.status(200).send("Successfully Deleted");
  }
  catch (err) {

    res.status(500).send("Error: " + err);
  }
}

const getProblemforadmin = async (req, res) => {
  const { id } = req.params;
  try {
    if (!id)
      return res.status(400).send("ID is Missing");

    const getProblem = await Problem.findById(id)
    if (!getProblem)
      return res.status(404).send("Problem is Missing");
    res.status(200).send(getProblem);
  } catch (err) {
    res.status(500).send("Error: " + err);
  }
}

const getProblemById = async (req, res) => {
  const { id } = req.params;

  try {
    if (!id)
      return res.status(400).send("ID is Missing");

    const getProblem = await Problem.findById(id)
      .select('_id title description difficulty tags visibleTestCases startCode')
      .lean();

    if (!getProblem)
      return res.status(404).send("Problem is Missing");

    const videos = await SolutionVideo.findOne({ problemId: id });

    if (videos) {
      getProblem.secureUrl = videos.secureUrl;
      getProblem.cloudinaryPublicId = videos.cloudinaryPublicId;
      getProblem.thumbnailUrl = videos.thumbnailUrl;
      getProblem.duration = videos.duration;
    }

    res.status(200).send(getProblem);

  } catch (err) {
    res.status(500).send("Error: " + err);
  }
};

const getAllProblem = async (req, res) => {
  try {
    const page  = parseInt(req.query.page)  || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip  = (page - 1) * limit;
 
    const totalProblems = await Problem.countDocuments({});
    const getProblem = await Problem.find({})
      .select('_id title difficulty tags')
      .skip(skip)
      .limit(limit);
 
    if (getProblem.length === 0 && page === 1)
      return res.status(404).send("Problem is Missing");
 
    res.status(200).json({
      problems: getProblem,
      currentPage: page,
      totalProblems,                              // <-- now sent to client
      totalPages: Math.ceil(totalProblems / limit),
      hasMore: skip + getProblem.length < totalProblems,
    });
  } catch (err) {
    res.status(500).send("Error: " + err);
  }
};
const problemsearch = async (req, res) => {
  try {
    const {
      q = "",
      difficulty,
      tag,
      page = 1,
      limit = 20
    } = req.query;

    const pipeline = [];
    if (q) {
      pipeline.push({
        $search: {
          index: "problemSearch",
          compound: {
            should: [
              {
                text: {
                  query: q,
                  path: "title",
                  fuzzy: {
                    maxEdits: 2
                  }
                }
              },
              {
                text: {
                  query: q,
                  path: "description"
                }
              },
              {
                text: {
                  query: q,
                  path: "tags"
                }
              }
            ]
          }
        }
      });
    }

    const match = {};

    if (difficulty) {
      match.difficulty = difficulty;
    }

    if (tag) {
      match.tags = tag;
    }
    if (Object.keys(match).length) {
      pipeline.push({
        $match: match
      });
    }
    pipeline.push({
      $project: {
        _id: 1,
        title: 1,
        description: 1,
        difficulty: 1,
        tags: 1,
        visibleTestCases: 1,
        startCode: 1,
      },
    });
    const results = await Problem.aggregate(pipeline);
    res.json(results);

  } catch (err) {
    res.status(500).json({
      error: err.message
    });
  }
};

module.exports = { updateproblem, deleteproblem, getProblemById, getAllProblem, problemsearch, getProblemforadmin };