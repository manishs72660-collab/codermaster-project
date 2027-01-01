const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");

const sourcePath = (file) => path.join(__dirname, "..", "src", file);
const resolved = require.resolve(sourcePath("models/Communityschema"));

let findFilter;
let findSkip;
let findLimit;
let findSort;

const Post = {
  find(filter) {
    findFilter = filter;
    return {
      populate() { return this; },
      select() { return this; },
      sort(sort) { findSort = sort; return this; },
      skip(skip) { findSkip = skip; return this; },
      limit(limit) { findLimit = limit; return this; },
      lean: async () => [{
        _id: "post-2",
        author: { firstName: "Ada" },
        title: "Database page",
        body: "Body",
        tags: ["help"],
        upvotes: [],
        comments: [],
        createdAt: new Date("2027-01-01T00:00:00.000Z"),
      }],
    };
  },
  countDocuments: async () => 26,
};

require.cache[resolved] = {
  id: resolved,
  filename: resolved,
  loaded: true,
  exports: Post,
};

const { getAllPosts } = require(sourcePath("controller/Communitycontroller"));

test("community feed applies tag filtering and offset pagination in Mongo-style queries", async () => {
  const response = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(data) { this.data = data; return this; },
  };

  await getAllPosts({
    query: { tag: "help", sort: "new", page: "3", limit: "10" },
  }, response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(findFilter, { tags: "help" });
  assert.equal(findSkip, 20);
  assert.equal(findLimit, 10);
  assert.deepEqual(findSort, { createdAt: -1, _id: -1 });
  assert.equal(response.data.total, 26);
  assert.equal(response.data.page, 3);
  assert.equal(response.data.limit, 10);
  assert.equal(response.data.posts[0].upvoteCount, 0);
  assert.equal(response.data.posts[0].commentCount, 0);
});

test("community pagination clamps invalid and oversized limits", async () => {
  const response = {
    status(code) { this.statusCode = code; return this; },
    json(data) { this.data = data; return this; },
  };

  await getAllPosts({
    query: { page: "-4", limit: "500" },
  }, response);

  assert.equal(findSkip, 0);
  assert.equal(findLimit, 50);
  assert.equal(response.data.page, 1);
  assert.equal(response.data.limit, 50);
});
