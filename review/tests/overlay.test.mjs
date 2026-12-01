// overlay.js must compute exactly the thread key build.py recorded for each page,
// or comments would save under one key and load from another.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync, existsSync } from "node:fs";

const require = createRequire(import.meta.url);
const { threadKey } = require("../overlay.js");
const index = new URL("../../site/review/threads.json", import.meta.url);

test("overlay threadKey matches review/__init__.py for every built page", { skip: !existsSync(index) && "site/ not built" }, () => {
  const threads = JSON.parse(readFileSync(index, "utf8"));
  assert.ok(Object.keys(threads).length > 0);
  for (const [thread, { path }] of Object.entries(threads)) {
    assert.equal(threadKey(thread.split(":")[0], "en", "", []), thread, path);
  }
});

test("Shopify pages have no routes, so any hash maps to home", () => {
  assert.equal(threadKey("p-5610878179", "en", "#reviews", []), "p-5610878179:en:home");
});
