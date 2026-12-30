const {
  getCompilerId,
  normalizeLanguage,
  runCodeSync,
  getExecutionStatus,
  OnlineCompilerError,
} = require("../services/onlineCompiler");

const runCode = async (req, res) => {
  try {
    const { code, language: rawLanguage, input = "" } = req.body || {};

    if (!code || !rawLanguage) {
      return res.status(400).json({ message: "code and language are required" });
    }

    const language = normalizeLanguage(rawLanguage);
    try {
      getCompilerId(language);
    } catch {
      return res.status(400).json({ message: `Unsupported language: ${rawLanguage}` });
    }

    const result = await runCodeSync({ code, language, input });
    const executionStatus = getExecutionStatus(result);
    const outcome = {
      success: "success",
      time_limit_exceeded: "timeout",
      memory_limit_exceeded: "memory_limit_exceeded",
      output_truncated: "output_truncated",
    }[executionStatus] || "execution_error";

    return res.status(200).json({
      outcome,
      statusDescription: executionStatus === "success" ? null : executionStatus,
      stdout: result.output,
      stderr: result.error,
      compileOutput: "",
      time: result.time || result.total,
      memory: result.memory,
      timeLimit: result.time_limit,
      memoryLimit: result.memory_limit,
      exitCode: result.exit_code,
    });
  } catch (err) {
    if (err instanceof OnlineCompilerError) {
      console.error("OnlineCompiler playground error:", {
        errorCode: err.errorCode,
        statusCode: err.statusCode,
      });
      return res.status(err.statusCode).json({
        message: err.message,
        errorCode: err.errorCode,
      });
    }
    console.error("runCode unexpected error:", err.message);
    return res.status(500).json({
      message: "Something went wrong while running your code. Please try again.",
    });
  }
};

module.exports = { runCode };