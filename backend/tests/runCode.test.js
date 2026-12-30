const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");
const axios = require("axios");
const onlineCompiler = require(path.join(__dirname, "..", "src", "services", "onlineCompiler"));
const sourcePath = (file) => path.join(__dirname, "..", "src", file);
const mockModule = (file, exports) => {
  const resolved = require.resolve(sourcePath(file));
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};

const successfulResponse = (output, extra = {}) => ({
  status: 200,
  data: JSON.stringify({
    output,
    error: "",
    status: "success",
    exit_code: 0,
    signal: null,
    truncated: false,
    time: "0.1",
    total: "0.2",
    memory: "1024",
    files: [],
    files_truncated: false,
    time_limit: 30,
    memory_limit: 512,
    ...extra,
  }),
});

const withRequest = async (request, callback) => {
  const previousRequest = axios.request;
  const previousKey = process.env.ONLINECOMPILER_API_KEY;
  process.env.ONLINECOMPILER_API_KEY = "test-onlinecompiler-key";
  axios.request = request;
  try {
    await callback();
  } finally {
    axios.request = previousRequest;
    if (previousKey === undefined) delete process.env.ONLINECOMPILER_API_KEY;
    else process.env.ONLINECOMPILER_API_KEY = previousKey;
  }
};

const problemId = "6a782f90a171715df2a29fd8";
const problem = {
  driverCode: [
    { language: "javascript", code: "driver()" },
    { language: "c++", code: "driver()" },
    { language: "java", code: "driver()" },
    { language: "python", code: "driver()" },
  ],
  visibleTestCases: [
    { input: "input-1", output: "output-1" },
    { input: "input-2", output: "output-2" },
  ],
  hiddenTestCases: [
    { input: "hidden-1", output: "answer-1" },
    { input: "hidden-2", output: "answer-2" },
  ],
  difficulty: "easy",
};
let findProblem = async () => problem;
mockModule("models/problemschema", { findById: (...args) => findProblem(...args) });
mockModule("models/Submission", {});
mockModule("models/Userdetail", {});
mockModule("controller/userproblem", {
  buildFullCode: (code, driver, language) => `${language}:${code}:${driver}`,
});
mockModule("queues/submissionQueue", { submissionQueue: {} });
const { runCode } = require(sourcePath("controller/submit"));
const { judge } = require(sourcePath("services/judgeService"));

const invokeRun = async ({
  id = problemId,
  body = { code: "solution()", language: "javascript" },
  userId = "user-1",
} = {}) => {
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
  await runCode({
    params: { id },
    body,
    result: userId ? { _id: userId } : null,
  }, response);
  return response;
};

test("maps CodeMaster languages to verified compiler identifiers", () => {
  assert.equal(onlineCompiler.getCompilerId("c++"), "g++-15");
  assert.equal(onlineCompiler.getCompilerId("cpp"), "g++-15");
  assert.equal(onlineCompiler.getCompilerId("java"), "openjdk-25");
  assert.equal(onlineCompiler.getCompilerId("python"), "python-3.14");
  assert.equal(onlineCompiler.getCompilerId("javascript"), "nodejs-24");
  assert.throws(() => onlineCompiler.getCompilerId("ruby"), /Unsupported language/);
});

test("sends the synchronous API request with the bare backend key and mapped compiler", async () => {
  await withRequest(async (request) => {
    assert.equal(request.url, "https://api.onlinecompiler.io/api/run-code-sync/");
    assert.equal(request.method, "POST");
    assert.equal(request.headers.Authorization, "test-onlinecompiler-key");
    assert.equal(request.headers["Content-Type"], "application/json");
    assert.deepEqual(request.data, {
      compiler: "python-3.14",
      code: "print(input())",
      input: "hello",
    });
    return successfulResponse("hello\n");
  }, async () => {
    const result = await onlineCompiler.runCodeSync({
      code: "print(input())",
      language: "python",
      input: "hello",
    });
    assert.equal(result.output, "hello\n");
  });
});

test("runs multiple cases with stdin and compares normalized output", async () => {
  const requests = [];
  await withRequest(async (request) => {
    requests.push(request.data);
    return successfulResponse(request.data.input === "1" ? "one\r\n" : "wrong");
  }, async () => {
    const results = await onlineCompiler.runTestCases({
      code: "source",
      language: "javascript",
      testCases: [
        { input: "1", output: "one\n" },
        { input: "2", output: "two" },
      ],
    });
    assert.deepEqual(requests.map(({ input }) => input), ["1", "2"]);
    assert.deepEqual(results.map(({ passed, status }) => [passed, status]), [
      [true, "accepted"],
      [false, "wrong_answer"],
    ]);
    assert.equal(results[1].errorMessage, "Wrong Answer");
    assert.equal(results[1].output, "wrong");
  });
});

test("keeps the visible-run response contract and evaluates each configured language", async () => {
  findProblem = async () => problem;
  const cases = [
    ["javascript", "nodejs-24"],
    ["cpp", "g++-15"],
    ["java", "openjdk-25"],
    ["python", "python-3.14"],
  ];
  await withRequest(async (request) => successfulResponse(
    request.data.input === "input-1" ? "output-1\n" : "output-2"
  ), async () => {
    for (const [language, compiler] of cases) {
      const response = await invokeRun({ body: { code: "solution()", language } });
      assert.equal(response.statusCode, 200);
      assert.equal(response.data.success, true);
      assert.equal(response.data.testCasesPassed, 2);
      assert.equal(response.data.totalTestCases, 2);
      assert.equal(response.data.testCases[0].stdin, "input-1");
      assert.equal(response.data.testCases[0].expected_output, "output-1");
      assert.equal(response.data.testCases[0].stdout, "output-1\n");
      assert.equal(response.data.testCases[0].passed, true);
      assert.equal(response.data.runtime, 0.2);
      assert.equal(response.data.memory, 1024);
      assert.equal(onlineCompiler.getCompilerId(language), compiler);
    }
  });
});

test("judges all hidden cases server-side and returns only aggregate verdict data", async () => {
  findProblem = async () => problem;
  const sentInputs = [];
  await withRequest(async (request) => {
    sentInputs.push(request.data.input);
    return successfulResponse(request.data.input === "hidden-1" ? "answer-1\n" : "answer-2");
  }, async () => {
    const verdict = await judge({
      problemId,
      code: "solution()",
      language: "javascript",
      job: { progress: {}, updateProgress: async () => {} },
    });
    assert.deepEqual(sentInputs, ["hidden-1", "hidden-2"]);
    assert.equal(verdict.status, "accepted");
    assert.equal(verdict.testCasesPassed, 2);
    assert.equal(verdict.totalTestCases, 2);
    assert.equal(verdict.difficulty, "easy");
    assert.equal(verdict.runtime, 0.2);
    assert.equal(Object.hasOwn(verdict, "testCases"), false);
  });
});

test("validates visible-run requests and returns provider failures as service errors", async () => {
  let queried = false;
  findProblem = async () => {
    queried = true;
    return problem;
  };
  const invalidId = await invokeRun({ id: "not-an-object-id" });
  assert.equal(invalidId.statusCode, 400);
  assert.equal(invalidId.data.errorCode, "INVALID_PROBLEM_ID");
  assert.equal(queried, false);

  const emptyCode = await invokeRun({ body: { code: " \n ", language: "javascript" } });
  assert.equal(emptyCode.statusCode, 400);
  assert.equal(emptyCode.data.errorCode, "INVALID_SOURCE_CODE");

  const unsupportedLanguage = await invokeRun({ body: { code: "x", language: "ruby" } });
  assert.equal(unsupportedLanguage.statusCode, 400);
  assert.equal(unsupportedLanguage.data.errorCode, "UNSUPPORTED_LANGUAGE");

  findProblem = async () => ({ ...problem, visibleTestCases: [] });
  const noTestCases = await invokeRun();
  assert.equal(noTestCases.statusCode, 422);
  assert.equal(noTestCases.data.errorCode, "TEST_CASES_UNAVAILABLE");

  findProblem = async () => problem;
  await withRequest(async () => ({ status: 404, data: "{}" }), async () => {
    const originalConsoleError = console.error;
    console.error = () => {};
    try {
      const unauthorized = await invokeRun();
      assert.equal(unauthorized.statusCode, 502);
      assert.equal(unauthorized.data.errorCode, "ONLINECOMPILER_AUTH_ERROR");
      assert.equal(unauthorized.data.error, undefined);
    } finally {
      console.error = originalConsoleError;
    }
  });
});

test("surfaces compiler and runtime diagnostics without inventing a provider verdict", async () => {
  await withRequest(async (request) => {
    if (request.data.code === "compile") {
      return successfulResponse("", {
        error: "SyntaxError: invalid syntax",
        status: "error",
        exit_code: 1,
      });
    }
    return successfulResponse("", {
      error: "RuntimeError: test",
      status: "error",
      exit_code: 1,
    });
  }, async () => {
    const results = await onlineCompiler.runTestCases({
      code: "compile",
      language: "python",
      testCases: [{ input: "", output: "unused" }],
    });
    assert.equal(results[0].status, "execution_error");
    assert.match(results[0].errorMessage, /SyntaxError/);

    const runtime = await onlineCompiler.runTestCases({
      code: "runtime",
      language: "python",
      testCases: [{ input: "", output: "unused" }],
    });
    assert.equal(runtime[0].status, "execution_error");
    assert.match(runtime[0].errorMessage, /RuntimeError/);
  });
});

test("maps documented timeout and memory exit codes to explicit failures", async () => {
  await withRequest(async (request) => {
    const exitCode = request.data.input === "timeout" ? 124 : 137;
    return successfulResponse("", {
      error: "",
      status: "error",
      exit_code: exitCode,
      signal: exitCode === 137 ? 9 : null,
    });
  }, async () => {
    const results = await onlineCompiler.runTestCases({
      code: "source",
      language: "c++",
      testCases: [
        { input: "timeout", output: "" },
        { input: "memory", output: "" },
      ],
    });
    assert.deepEqual(results.map(({ status, errorMessage }) => [status, errorMessage]), [
      ["time_limit_exceeded", "Time Limit Exceeded"],
      ["memory_limit_exceeded", "Memory Limit Exceeded"],
    ]);
  });
});

test("does not compare output that the provider reports as truncated", async () => {
  await withRequest(async () => successfulResponse("partial", {
    status: "error",
    exit_code: 153,
    truncated: true,
  }), async () => {
    const [result] = await onlineCompiler.runTestCases({
      code: "source",
      language: "javascript",
      testCases: [{ input: "", output: "partial" }],
    });
    assert.equal(result.passed, false);
    assert.equal(result.status, "output_truncated");
    assert.match(result.errorMessage, /truncated/);
  });
});

test("handles authentication, malformed requests, throttling, and provider errors", async () => {
  const cases = [
    [400, "ONLINECOMPILER_BAD_REQUEST", false],
    [401, "ONLINECOMPILER_AUTH_ERROR", false],
    [403, "ONLINECOMPILER_AUTH_ERROR", false],
    [404, "ONLINECOMPILER_AUTH_ERROR", false],
    [429, "ONLINECOMPILER_RATE_LIMITED", true],
    [500, "ONLINECOMPILER_UPSTREAM_ERROR", true],
    [502, "ONLINECOMPILER_UPSTREAM_ERROR", true],
    [503, "ONLINECOMPILER_UPSTREAM_ERROR", true],
    [504, "ONLINECOMPILER_UPSTREAM_ERROR", true],
  ];
  await withRequest(async () => ({ status: 200 }), async () => {
    for (const [status, errorCode, retryable] of cases) {
      axios.request = async () => ({ status, data: "{}" });
      await assert.rejects(
        onlineCompiler.runCodeSync({ code: "source", language: "java" }),
        (error) => error.errorCode === errorCode && error.retryable === retryable
      );
    }
  });
});

test("classifies network timeouts and unavailable hosts as retryable", async () => {
  await withRequest(async () => {
    const error = new Error("request timed out");
    error.code = "ECONNABORTED";
    throw error;
  }, async () => {
    await assert.rejects(
      onlineCompiler.runCodeSync({ code: "source", language: "java" }),
      { errorCode: "ONLINECOMPILER_TIMEOUT", statusCode: 504, retryable: true }
    );
  });
  await withRequest(async () => {
    const error = new Error("host unavailable");
    error.code = "ENOTFOUND";
    throw error;
  }, async () => {
    await assert.rejects(
      onlineCompiler.runCodeSync({ code: "source", language: "java" }),
      { errorCode: "ONLINECOMPILER_UNAVAILABLE", statusCode: 503, retryable: true }
    );
  });
});

test("rejects invalid JSON and missing required output", async () => {
  await withRequest(async () => ({ status: 200, data: "not json" }), async () => {
    await assert.rejects(
      onlineCompiler.runCodeSync({ code: "source", language: "java" }),
      { errorCode: "ONLINECOMPILER_INVALID_JSON" }
    );
  });
  await withRequest(async () => ({
    status: 200,
    data: JSON.stringify({ error: "", status: "success", exit_code: 0 }),
  }), async () => {
    await assert.rejects(
      onlineCompiler.runCodeSync({ code: "source", language: "java" }),
      { errorCode: "ONLINECOMPILER_INVALID_RESPONSE" }
    );
  });
});

test("requires a backend API key before making requests", async () => {
  const previousKey = process.env.ONLINECOMPILER_API_KEY;
  const previousRequest = axios.request;
  delete process.env.ONLINECOMPILER_API_KEY;
  axios.request = async () => {
    assert.fail("request should not be made without a key");
  };
  try {
    await assert.rejects(
      onlineCompiler.runCodeSync({ code: "source", language: "java" }),
      { errorCode: "ONLINECOMPILER_NOT_CONFIGURED", statusCode: 500 }
    );
  } finally {
    axios.request = previousRequest;
    if (previousKey !== undefined) process.env.ONLINECOMPILER_API_KEY = previousKey;
  }
});

test("reuses completed test results on a retry instead of executing them again", async () => {
  let calls = 0;
  let progress = {};
  const job = {
    get progress() {
      return progress;
    },
    async updateProgress(value) {
      progress = value;
    },
  };
  await withRequest(async () => {
    calls += 1;
    if (calls === 2) return { status: 503, data: "{}" };
    return successfulResponse("same");
  }, async () => {
    const args = {
      code: "source",
      language: "python",
      testCases: [
        { input: "1", output: "same" },
        { input: "2", output: "same" },
      ],
      job,
      includeOutput: false,
    };
    await assert.rejects(onlineCompiler.runTestCases(args), {
      errorCode: "ONLINECOMPILER_UPSTREAM_ERROR",
    });
    const results = await onlineCompiler.runTestCases(args);
    assert.equal(calls, 3);
    assert.equal(results.length, 2);
    assert.deepEqual(results.map(({ passed }) => passed), [true, true]);
  });
});

test("runs separate submissions concurrently", async () => {
  let active = 0;
  let maximum = 0;
  await withRequest(async (request) => {
    active += 1;
    maximum = Math.max(maximum, active);
    await new Promise((resolve) => setTimeout(resolve, 10));
    active -= 1;
    return successfulResponse(request.data.input);
  }, async () => {
    await Promise.all(["one", "two"].map((input) => onlineCompiler.runTestCases({
      code: "source",
      language: "javascript",
      testCases: [{ input, output: input }],
    })));
    assert.equal(maximum, 2);
  });
});
