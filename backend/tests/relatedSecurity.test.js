const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");

const sourcePath = (file) => path.join(__dirname, "..", "src", file);
const mockModule = (file, exports) => {
  const resolved = require.resolve(sourcePath(file));
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};
const makeResponse = () => ({
  statusCode: 200,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(data) {
    this.data = data;
    return this;
  },
});

const User = {
  findById: () => ({
    select: async () => ({ _id: "user-1", role: "User" }),
  }),
};
mockModule("models/Userschema", User);
mockModule("config/redis", { exists: async () => 0 });
process.env.JWT_KEY = "admin-role-test-key";
const jwt = require("jsonwebtoken");
const userAuth = require(sourcePath("middleware/userauth"));
const adminMiddleware = require(sourcePath("middleware/adminmiddleware"));

test("unauthenticated requests are rejected and stale admin claims do not grant access", async () => {
  const unauthenticated = makeResponse();
  await userAuth({ cookies: {} }, unauthenticated, () => assert.fail("next should not run"));
  assert.equal(unauthenticated.statusCode, 401);

  const staleAdmin = makeResponse();
  await adminMiddleware({
    cookies: { accessToken: jwt.sign({ _id: "user-1", role: "Admin" }, process.env.JWT_KEY) },
  }, staleAdmin, () => assert.fail("demoted user must not pass"));
  assert.equal(staleAdmin.statusCode, 403);
});

let populatedFields = [];
const feedPost = {
  _id: "post-1",
  title: "Question",
  author: { _id: "author-1", firstName: "Ada", profileImage: "/avatar.png" },
  comments: [],
  upvotes: [],
  createdAt: new Date(),
};
const Post = {
  find: () => ({
    populate(_path, fields) {
      populatedFields.push(fields);
      return this;
    },
    select() {
      return this;
    },
    sort() {
      return this;
    },
    skip() {
      return this;
    },
    limit() {
      return this;
    },
    lean: async () => [{ ...feedPost }],
  }),
  countDocuments: async () => 1,
  findById: () => ({
    populate(_path, fields) {
      populatedFields.push(fields);
      return this;
    },
    lean: async () => ({
      ...feedPost,
      comments: [{
        _id: "comment-1",
        body: "A comment",
        author: { _id: "author-2", firstName: "Lin", profileImage: "/avatar.png" },
        upvotes: [],
      }],
    }),
  }),
};
mockModule("models/Communityschema", Post);
const communityController = require(sourcePath("controller/Communitycontroller"));

test("public community feed and post responses do not populate user emails", async () => {
  populatedFields = [];
  const feedResponse = makeResponse();
  await communityController.getAllPosts({ query: {} }, feedResponse);
  assert.equal(populatedFields[0], "firstName lastName profileImage");
  assert.equal("emailId" in feedResponse.data.posts[0].author, false);

  populatedFields = [];
  const postResponse = makeResponse();
  await communityController.getPostById({
    params: { id: "post-1" },
  }, postResponse);
  assert.deepEqual(populatedFields, [
    "firstName lastName profileImage",
    "firstName lastName profileImage",
  ]);
  assert.equal("emailId" in postResponse.data.author, false);
  assert.equal("emailId" in postResponse.data.comments[0].author, false);
});
