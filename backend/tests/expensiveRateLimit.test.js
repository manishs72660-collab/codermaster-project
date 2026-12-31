const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");

const sourcePath = (file) => path.join(__dirname, "..", "src", file);
const mockModule = (file, exports) => {
  const resolved = require.resolve(sourcePath(file));
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};

let evalResult = [1, 0];
let evalError;
let evalCall;
const redis = {
  async eval(script, options) {
    evalCall = { script, options };
    if (evalError) throw evalError;
    return evalResult;
  },
};
mockModule("config/redis", redis);

const createRateLimiter = require(sourcePath("middleware/expensiveRateLimit"));

const invoke = async (limiter, request = {}) => {
  const res = {
    statusCode: 200,
    headers: {},
    set(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.data = data;
      return this;
    },
  };
  let nextCalled = false;
  await limiter({
    result: { _id: "user-1" },
    ip: "203.0.113.10",
    ...request,
  }, res, () => {
    nextCalled = true;
  });
  return { res, nextCalled };
};

test("uses atomic Redis limits keyed by user and IP across request parameters", async () => {
  evalResult = [1, 0];
  evalError = undefined;
  const limiter = createRateLimiter("compilerRun");
  const { res, nextCalled } = await invoke(limiter);

  assert.equal(nextCalled, true);
  assert.equal(res.statusCode, 200);
  assert.equal(evalCall.options.keys.length, 2);
  assert.match(evalCall.options.keys[0], /^rate:compilerRun:user:/);
  assert.match(evalCall.options.keys[1], /^rate:compilerRun:ip:/);
  assert.match(evalCall.script, /ZADD/);
  assert.equal(evalCall.options.arguments[2], "60");
  assert.equal(evalCall.options.arguments[3], "6");

  const firstKeys = evalCall.options.keys;
  await invoke(limiter, { body: { code: "different payload" } });
  assert.deepEqual(evalCall.options.keys, firstKeys);
});

test("returns 429 with Retry-After when Redis signals a limit breach", async () => {
  evalResult = [0, 9];
  const { res, nextCalled } = await invoke(createRateLimiter("aiSolve"));

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 429);
  assert.equal(res.headers["Retry-After"], "9");
  assert.equal(res.data.retryAfterSeconds, 9);
});

test("fails closed with 503 when Redis is unavailable", async () => {
  evalError = new Error("Redis unavailable");
  const { res, nextCalled } = await invoke(createRateLimiter("duelSubmission"));

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 503);
  assert.equal(res.headers["Retry-After"], "1");
});
