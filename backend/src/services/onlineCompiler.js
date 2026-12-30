const axios = require("axios");

const ENDPOINT = "https://api.onlinecompiler.io/api/run-code-sync/";
const REQUEST_TIMEOUT = 60000;

const COMPILERS = Object.freeze({
  "c++": "g++-15",
  java: "openjdk-25",
  python: "python-3.14",
  javascript: "nodejs-24",
});

class OnlineCompilerError extends Error {
  constructor(message, errorCode, statusCode, retryable = false) {
    super(message);
    this.name = "OnlineCompilerError";
    this.errorCode = errorCode;
    this.statusCode = statusCode;
    this.retryable = retryable;
  }
}

const normalizeLanguage = (language) => {
  if (typeof language !== "string") return "";
  const normalized = language.trim().toLowerCase();
  if (normalized === "cpp") return "c++";
  if (normalized === "python3") return "python";
  return normalized;
};

const getCompilerId = (language) => {
  const compiler = COMPILERS[normalizeLanguage(language)];
  if (!compiler) throw new Error(`Unsupported language: ${language}`);
  return compiler;
};

const parseResponseBody = (body) => {
  if (typeof body !== "string") return body;
  try {
    return JSON.parse(body);
  } catch {
    throw new OnlineCompilerError(
      "OnlineCompiler returned invalid JSON.",
      "ONLINECOMPILER_INVALID_JSON",
      502
    );
  }
};

const handleHttpError = (status) => {
  if (status === 401 || status === 403 || status === 404) {
    return new OnlineCompilerError(
      "OnlineCompiler authentication failed. Check ONLINECOMPILER_API_KEY.",
      "ONLINECOMPILER_AUTH_ERROR",
      502
    );
  }
  if (status === 400) {
    return new OnlineCompilerError(
      "OnlineCompiler rejected the execution request.",
      "ONLINECOMPILER_BAD_REQUEST",
      502
    );
  }
  if (status === 429) {
    return new OnlineCompilerError(
      "OnlineCompiler rate limit reached.",
      "ONLINECOMPILER_RATE_LIMITED",
      503,
      true
    );
  }
  if (status >= 500) {
    return new OnlineCompilerError(
      `OnlineCompiler service returned HTTP ${status}.`,
      "ONLINECOMPILER_UPSTREAM_ERROR",
      status === 504 ? 504 : status === 503 ? 503 : 502,
      true
    );
  }
  return new OnlineCompilerError(
    `OnlineCompiler returned unexpected HTTP ${status}.`,
    "ONLINECOMPILER_HTTP_ERROR",
    502
  );
};

async function runCodeSync({ code, language, input = "" }) {
  const apiKey = process.env.ONLINECOMPILER_API_KEY;
  if (!apiKey) {
    throw new OnlineCompilerError(
      "OnlineCompiler is not configured. Set ONLINECOMPILER_API_KEY.",
      "ONLINECOMPILER_NOT_CONFIGURED",
      500
    );
  }
  if (typeof code !== "string" || typeof input !== "string") {
    throw new OnlineCompilerError(
      "Code and input must be strings.",
      "ONLINECOMPILER_INVALID_REQUEST",
      400
    );
  }

  let compiler;
  try {
    compiler = getCompilerId(language);
  } catch {
    throw new OnlineCompilerError(
      `Unsupported language: ${language}`,
      "ONLINECOMPILER_UNSUPPORTED_LANGUAGE",
      400
    );
  }

  let response;
  try {
    response = await axios.request({
      method: "POST",
      url: ENDPOINT,
      headers: {
        Authorization: apiKey,
        "Content-Type": "application/json",
      },
      data: {
        compiler,
        code,
        input,
      },
      timeout: REQUEST_TIMEOUT,
      responseType: "text",
      transformResponse: [(body) => body],
      validateStatus: () => true,
    });
  } catch (error) {
    const timedOut = error.code === "ECONNABORTED" ||
      error.code === "ETIMEDOUT" ||
      error.name === "AbortError";
    const networkCode = typeof error.code === "string" ? error.code : "UNKNOWN";
    console.error("OnlineCompiler request failed:", {
      errorCode: networkCode,
      timedOut,
    });
    throw new OnlineCompilerError(
      timedOut
        ? "OnlineCompiler request timed out."
        : "OnlineCompiler could not be reached.",
      timedOut ? "ONLINECOMPILER_TIMEOUT" : "ONLINECOMPILER_UNAVAILABLE",
      timedOut ? 504 : 503,
      true
    );
  }

  if (response.status < 200 || response.status >= 300) {
    throw handleHttpError(response.status);
  }

  const result = parseResponseBody(response.data);
  if (!result || typeof result !== "object" ||
    typeof result.output !== "string" ||
    typeof result.error !== "string" ||
    !["success", "error"].includes(result.status) ||
    !Number.isInteger(result.exit_code) ||
    !(result.signal === null || Number.isInteger(result.signal)) ||
    typeof result.truncated !== "boolean" ||
    !Number.isFinite(Number(result.time)) ||
    !Number.isFinite(Number(result.total)) ||
    !Number.isFinite(Number(result.memory)) ||
    !Array.isArray(result.files) ||
    typeof result.files_truncated !== "boolean" ||
    !Number.isFinite(result.time_limit) ||
    !Number.isFinite(result.memory_limit)) {
    throw new OnlineCompilerError(
      "OnlineCompiler returned an incomplete execution result.",
      "ONLINECOMPILER_INVALID_RESPONSE",
      502
    );
  }
  if ((result.status === "success") !== (result.exit_code === 0)) {
    throw new OnlineCompilerError(
      "OnlineCompiler returned an inconsistent execution result.",
      "ONLINECOMPILER_INVALID_RESPONSE",
      502
    );
  }
  if (result.exit_code === -1) {
    throw new OnlineCompilerError(
      "OnlineCompiler could not execute the program.",
      "ONLINECOMPILER_EXECUTION_FAILED",
      503,
      true
    );
  }

  return result;
}

const normalizeOutput = (output) => output.replace(/\r\n?/g, "\n").trim();

const getExecutionStatus = (result) => {
  if (result.exit_code === 124) return "time_limit_exceeded";
  if (result.exit_code === 137 || result.signal === 9) return "memory_limit_exceeded";
  if (result.truncated === true) return "output_truncated";
  if (result.status !== "success" || result.exit_code !== 0) return "execution_error";
  return "success";
};

const evaluateResult = (result, testCase, includeOutput) => {
  const executionStatus = getExecutionStatus(result);
  const passed = executionStatus === "success" &&
    normalizeOutput(result.output) === normalizeOutput(testCase.output);
  const status = passed
    ? "accepted"
    : executionStatus === "success"
      ? "wrong_answer"
      : executionStatus;
  let errorMessage = null;
  if (status === "wrong_answer") errorMessage = "Wrong Answer";
  else if (status === "time_limit_exceeded") errorMessage = "Time Limit Exceeded";
  else if (status === "memory_limit_exceeded") errorMessage = "Memory Limit Exceeded";
  else if (status === "output_truncated") {
    errorMessage = "Execution output was truncated by OnlineCompiler.";
  } else if (status === "execution_error") {
    errorMessage = result.error || `Execution failed with exit code ${result.exit_code}.`;
  }

  const evaluated = {
    passed,
    status,
    errorMessage,
    time: Number(result.time),
    memory: Number(result.memory),
    timeLimit: result.time_limit,
    memoryLimit: result.memory_limit,
  };

  if (includeOutput) {
    evaluated.input = testCase.input;
    evaluated.expectedOutput = testCase.output;
    evaluated.output = result.output;
    evaluated.stderr = result.error;
  }

  return evaluated;
};

async function runTestCases({ code, language, testCases, job, includeOutput = true }) {
  if (!Array.isArray(testCases) || testCases.length === 0) {
    throw new OnlineCompilerError(
      "No test cases are available to run.",
      "TEST_CASES_UNAVAILABLE",
      422
    );
  }

  const previousResults = Array.isArray(job?.progress?.testResults)
    ? job.progress.testResults
    : [];
  const results = [];

  for (let index = 0; index < testCases.length; index += 1) {
    const trace = {
      submissionId: job?.data?.submissionId ? String(job.data.submissionId) : null,
      jobId: job?.id || null,
      testCase: index + 1,
      totalTestCases: testCases.length,
      language,
    };
    const checkpoint = previousResults[index];
    if (checkpoint && typeof checkpoint.passed === "boolean") {
      results.push(checkpoint);
      console.info("[execution] reusing test-case checkpoint", {
        ...trace,
        status: checkpoint.status,
      });
      continue;
    }

    const testCase = testCases[index];
    if (typeof testCase?.input !== "string" || typeof testCase?.output !== "string") {
      throw new OnlineCompilerError(
        "A test case is missing valid input or expected output.",
        "INVALID_TEST_CASE",
        422
      );
    }

    console.info("[execution] OnlineCompiler request started", trace);
    let execution;
    try {
      execution = await runCodeSync({ code, language, input: testCase.input });
    } catch (error) {
      console.error("[execution] OnlineCompiler request failed", {
        ...trace,
        errorCode: error.errorCode || error.code || null,
        error: error.message,
      });
      throw error;
    }
    const evaluated = evaluateResult(execution, testCase, includeOutput);
    results.push(evaluated);
    console.info("[execution] test case completed", {
      ...trace,
      status: evaluated.status,
      passed: evaluated.passed,
    });

    if (job?.updateProgress) {
      await job.updateProgress({
        testResults: results.map(({ passed, status, errorMessage, time, memory }) => ({
          passed,
          status,
          errorMessage,
          time,
          memory,
        })),
      });
    }
  }

  return results;
}

module.exports = {
  OnlineCompilerError,
  getCompilerId,
  getExecutionStatus,
  normalizeLanguage,
  normalizeOutput,
  runCodeSync,
  runTestCases,
};
