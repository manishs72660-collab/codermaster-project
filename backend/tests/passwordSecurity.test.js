const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");

process.env.JWT_KEY = "password-test-access-key";
process.env.JWT_REFRESH_KEY = "password-test-refresh-key";

const sourcePath = (file) => path.join(__dirname, "..", "src", file);
const mockModule = (file, exports) => {
  const resolved = require.resolve(sourcePath(file));
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};

let storedUser;
const User = {
  findOne: async ({ emailId }) => (
    storedUser?.emailId === emailId ? storedUser : null
  ),
  exists: async ({ emailId }) => storedUser?.emailId === emailId,
  create: async (data) => {
    storedUser = { _id: "user-1", ...data };
    return storedUser;
  },
};
mockModule("models/Userschema", User);
mockModule("models/collagescheam", {});
mockModule("config/redis", { set: async () => "OK" });
mockModule("config/firebaseAdmin", {});
mockModule("models/Submission", {});

const auth = require(sourcePath("controller/auth"));
const validateUser = require(sourcePath("utils/Validator"));

const account = (password) => ({
  firstName: "Ada",
  emailId: "ada@example.com",
  password,
});

test("registration rejects empty, one-character, and seven-character passwords", async () => {
  for (const password of ["", "x", "1234567"]) {
    await assert.rejects(auth.createAccount(account(password)), {
      message: "Password must be at least 8 characters long",
    });
  }
  await assert.rejects(validateUser(account("1234567")), {
    message: "Password must be at least 8 characters long",
  });
  assert.equal(storedUser, undefined);
});

test("eight-character password is accepted and valid password login still works", async () => {
  storedUser = undefined;
  await auth.createAccount(account("password"));
  assert.ok(storedUser.password !== "password");
  assert.equal(storedUser.password.length > 8, true);

  const res = {
    statusCode: 200,
    cookies: {},
    cookie(name, value) {
      this.cookies[name] = value;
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
  await auth.login({ body: { emailId: "ada@example.com", password: "password" } }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.data.user.emailId, "ada@example.com");
  assert.ok(res.cookies.accessToken);
});
