import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const appPath = path.join(testDir, "..", "src", "App.jsx");

test("route table uses lazy imports and a Suspense fallback", async () => {
  const source = await readFile(appPath, "utf8");

  assert.match(source, /lazy\(\(\) => import\("\.\/pages\/Homepage"\)\)/);
  assert.match(source, /lazy\(\(\) => import\("\.\/pages\/editor"\)\)/);
  assert.match(source, /<Suspense fallback=\{<RouteLoadingFallback\s*\/>\}>/);
  assert.match(source, /function RouteLoadingFallback/);
});
