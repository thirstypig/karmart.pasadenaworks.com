import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { validThread, parseComment, parseAddressed, isAdmin, newestFirst, MAX_TEXT, MAX_NAME, MAX_PER_THREAD } from "../src/lib.js";

const ORIGIN = "https://karmart.pasadenaworks.com";
const LOCAL = "http://localhost:8765";
const fakeKV = (seed = {}) => {
  const store = new Map(Object.entries(seed));
  return { store, get: async k => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); },
    list: async () => ({ keys: [...store.keys()].map(name => ({ name })), list_complete: true }) };
};
const env = kv => ({ COMMENTS: kv, ALLOWED_ORIGINS: `${ORIGIN},${LOCAL}` });
const req = (path, { method = "GET", body, origin = ORIGIN, auth } = {}) =>
  new Request("https://karmart-review.example.workers.dev" + path, {
    method,
    headers: { Origin: origin, "Content-Type": "application/json", ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });

test("thread regex accepts page:route slugs only", () => {
  for (const ok of ["index:en:home", "index:en:practitioner-terms", "index:zh-hant:portal", "b:en:home"]) assert.ok(validThread(ok), ok);
  for (const bad of ["", "index", "index:home", "index:en:", ":en:home", "Index:en:home", "index:en:home ", "index:en:../x",
    "index:en:a--b", "index:en:home:x", "index:zh_Hant:home", "__proto__",
    "x".repeat(30) + ":en:" + "y".repeat(50), null, 42]) assert.ok(!validThread(bad), String(bad));
});

test("parseComment trims, rejects empty and over-long text", () => {
  const meta = { id: "1", createdAt: "2026-09-29T00:00:00.000Z" };
  assert.equal(parseComment({ name: "Ann", thread: "index:en:home", text: "  hi \n" }, meta).comment.text, "hi");
  assert.match(parseComment({ name: "Ann", thread: "index:en:home", text: "   " }, meta).error, /empty/);
  assert.match(parseComment({ name: "Ann", thread: "index:en:home", text: 5 }, meta).error, /empty/);
  assert.match(parseComment({ name: "Ann", thread: "index:en:home", text: "x".repeat(MAX_TEXT + 1) }, meta).error, /longer/);
  assert.ok(parseComment({ name: "Ann", thread: "index:en:home", text: "x".repeat(MAX_TEXT) }, meta).comment);
  assert.match(parseComment({ name: "Ann", thread: "nope", text: "hi" }, meta).error, /thread/);
  assert.match(parseComment(null, meta).error, /object/);
});

test("parseComment pins need both coordinates in 0–100", () => {
  const meta = { id: "1", createdAt: "t" };
  const base = { name: "Ann", thread: "index:en:home", text: "hi" };
  assert.deepEqual(parseComment({ ...base, xPercent: 12.3456, yPercent: 0 }, meta).comment,
    { id: "1", name: "Ann", text: "hi", createdAt: "t", xPercent: 12.35, yPercent: 0 });
  assert.match(parseComment({ ...base, xPercent: 5 }, meta).error, /both/);
  assert.match(parseComment({ ...base, xPercent: 101, yPercent: 5 }, meta).error, /0–100/);
  assert.match(parseComment({ ...base, xPercent: "5", yPercent: 5 }, meta).error, /0–100/);
  assert.match(parseComment({ ...base, xPercent: NaN, yPercent: 5 }, meta).error, /0–100/);
  assert.equal(parseComment({ ...base, xPercent: null, yPercent: null }, meta).comment.xPercent, undefined);
});

test("newestFirst sorts by createdAt descending", () => {
  const list = [{ createdAt: "2026-09-29T01:00:00Z" }, { createdAt: "2026-09-29T03:00:00Z" }, { createdAt: "2026-09-29T02:00:00Z" }];
  assert.deepEqual(newestFirst(list).map(c => c.createdAt[12]), ["3", "2", "1"]);
});

test("POST then GET round-trips, newest first, stored under the thread key", async () => {
  const kv = fakeKV();
  const a = await worker.fetch(req("/comments", { method: "POST", body: { name: "Ann", thread: "index:en:portal", text: "first" } }), env(kv));
  assert.equal(a.status, 201);
  assert.equal(a.headers.get("Access-Control-Allow-Origin"), ORIGIN);
  await new Promise(r => setTimeout(r, 2));
  await worker.fetch(req("/comments", { method: "POST", body: { name: "Ann", thread: "index:en:portal", text: "second", xPercent: 50, yPercent: 20 } }), env(kv));
  assert.deepEqual([...kv.store.keys()], ["index:en:portal"]);
  const res = await worker.fetch(req("/comments?thread=index:en:portal"), env(kv));
  const { comments } = await res.json();
  assert.deepEqual(comments.map(c => c.text), ["second", "first"]);
  assert.equal(comments[0].yPercent, 20);
});

test("invalid thread cannot read or write other keys", async () => {
  const kv = fakeKV({ secret: '["nope"]' });
  assert.equal((await worker.fetch(req("/comments?thread=secret"), env(kv))).status, 400);
  assert.equal((await worker.fetch(req("/comments"), env(kv))).status, 400);
  const w = await worker.fetch(req("/comments", { method: "POST", body: { name: "Ann", thread: "secret", text: "x" } }), env(kv));
  assert.equal(w.status, 400);
  assert.equal(kv.store.get("secret"), '["nope"]');
});

test("CORS: other origins are refused; preflight works", async () => {
  const kv = fakeKV();
  const evil = await worker.fetch(req("/comments", { method: "POST", origin: "https://evil.example", body: { name: "Ann", thread: "index:en:home", text: "x" } }), env(kv));
  assert.equal(evil.status, 403);
  assert.equal(evil.headers.get("Access-Control-Allow-Origin"), null);
  assert.equal(kv.store.size, 0);
  const pre = await worker.fetch(req("/comments", { method: "OPTIONS" }), env(kv));
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get("Access-Control-Allow-Methods"), /POST/);
});

test("bad JSON, huge bodies, full threads and other methods are rejected", async () => {
  const kv = fakeKV();
  assert.equal((await worker.fetch(req("/comments", { method: "POST", body: "{nope" }), env(kv))).status, 400);
  assert.equal((await worker.fetch(req("/comments", { method: "POST", body: "x".repeat(9000) }), env(kv))).status, 413);
  assert.equal((await worker.fetch(req("/comments", { method: "DELETE" }), env(kv))).status, 405);
  assert.equal((await worker.fetch(req("/other"), env(kv))).status, 404);
  const full = fakeKV({ "index:en:home": JSON.stringify(Array.from({ length: MAX_PER_THREAD }, (_, i) => ({ id: String(i), text: "x", createdAt: "t" }))) });
  assert.equal((await worker.fetch(req("/comments", { method: "POST", body: { name: "Ann", thread: "index:en:home", text: "one more" } }), env(full))).status, 409);
});

test("corrupt stored value reads as empty", async () => {
  const res = await worker.fetch(req("/comments?thread=index:en:home"), env(fakeKV({ "index:en:home": "{not json" })));
  assert.deepEqual(await res.json(), { comments: [] });
});

test("KARMART: thread keys from build.py are valid; the local test origin is allowed; VIPOK's origin is not", async () => {
  for (const ok of ["home:en:home", "p-1234567890:en:home", "c-all-p2:en:home", "c-list:en:home", "contact:en:home", "privacy-policy:en:home"])
    assert.ok(validThread(ok), ok);
  const kv = fakeKV();
  const local = await worker.fetch(req("/comments?thread=home:en:home", { origin: LOCAL }), env(kv));
  assert.equal(local.status, 200);
  assert.equal(local.headers.get("Access-Control-Allow-Origin"), LOCAL);
  const vipok = await worker.fetch(req("/comments?thread=home:en:home", { origin: "https://vipok.pasadenaworks.com" }), env(kv));
  assert.equal(vipok.status, 403);
});

test("name is required, trimmed, whitespace-collapsed and length-capped", () => {
  const meta = { id: "1", createdAt: "t" };
  const base = { thread: "home:en:home", text: "hi" };
  assert.equal(parseComment({ ...base, name: "  Ann   Lee " }, meta).comment.name, "Ann Lee");
  assert.match(parseComment(base, meta).error, /name/);
  assert.match(parseComment({ ...base, name: "   " }, meta).error, /name/);
  assert.match(parseComment({ ...base, name: 7 }, meta).error, /name/);
  assert.match(parseComment({ ...base, name: "x".repeat(MAX_NAME + 1) }, meta).error, /Name is longer/);
  assert.ok(parseComment({ ...base, name: "x".repeat(MAX_NAME) }, meta).comment);
});

test("GET /comments/all returns every non-empty valid thread, newest first, and skips foreign keys", async () => {
  const kv = fakeKV({ secret: '["nope"]', "c-all:en:home": "[]" });
  await worker.fetch(req("/comments", { method: "POST", body: { name: "Ann", thread: "home:en:home", text: "one" } }), env(kv));
  await new Promise(r => setTimeout(r, 2));
  await worker.fetch(req("/comments", { method: "POST", body: { name: "Bo", thread: "home:en:home", text: "two" } }), env(kv));
  await worker.fetch(req("/comments", { method: "POST", body: { name: "Bo", thread: "p-1:en:home", text: "pin", xPercent: 1, yPercent: 2 } }), env(kv));
  const res = await worker.fetch(req("/comments/all"), env(kv));
  assert.equal(res.status, 200);
  const { threads } = await res.json();
  assert.deepEqual(threads.map(t => t.thread).sort(), ["home:en:home", "p-1:en:home"]);
  assert.deepEqual(threads.find(t => t.thread === "home:en:home").comments.map(c => `${c.name}:${c.text}`), ["Bo:two", "Ann:one"]);
  assert.equal((await worker.fetch(req("/comments/all", { method: "POST", body: "{}" }), env(kv))).status, 405);
  assert.equal((await worker.fetch(req("/comments/all", { origin: "https://evil.example" }), env(kv))).status, 403);
});

const KEY = "test-admin-key-0123456789";
const adminEnv = kv => ({ ...env(kv), ADMIN_KEY: KEY });

test("parseAddressed validates thread, id and a real YYYY-MM-DD date", () => {
  const now = Date.UTC(2026, 11, 1, 12);
  const b = { thread: "home:en:home", id: "abc" };
  assert.deepEqual(parseAddressed({ ...b, date: "2026-12-01" }, now), { ...b, date: "2026-12-01" });
  assert.deepEqual(parseAddressed({ ...b, date: null }, now), { ...b, date: null });
  assert.ok(parseAddressed({ ...b, date: "2026-12-02" }, now).date, "tomorrow allowed (time zones)");
  for (const bad of ["2026-02-31", "2026-13-01", "12/01/2026", "2026-12-1", "", 5, undefined, "2027-01-05", "2019-01-01"])
    assert.ok(parseAddressed({ ...b, date: bad }, now).error, String(bad));
  assert.match(parseAddressed({ thread: "secret", id: "a", date: null }).error, /thread/);
  assert.match(parseAddressed({ thread: "home:en:home", id: "", date: null }).error, /id/);
});

test("isAdmin needs the exact key, and nobody is admin when the secret is unset", () => {
  assert.ok(isAdmin(`Bearer ${KEY}`, KEY));
  assert.ok(!isAdmin(`Bearer ${KEY}x`, KEY));
  assert.ok(!isAdmin(`Bearer ${KEY.slice(0, -1)}`, KEY));
  assert.ok(!isAdmin(null, KEY));
  assert.ok(!isAdmin("Bearer ", undefined));
  assert.ok(!isAdmin("Bearer short", "short"));
});

test("addressed: admin stamps and reopens a comment; others get 401; it stays in /comments/all", async () => {
  const kv = fakeKV();
  const post = await worker.fetch(req("/comments", { method: "POST", body: { name: "Ann", thread: "home:en:home", text: "fix this" } }), adminEnv(kv));
  const { comment } = await post.json();
  const mark = (auth, date = "2026-11-30") => worker.fetch(req("/comments/addressed",
    { method: "POST", auth, body: { thread: "home:en:home", id: comment.id, date } }), adminEnv(kv));
  assert.equal((await mark(undefined)).status, 401);
  assert.equal((await mark("wrong-key-wrong-key-xx")).status, 401);
  assert.equal((await worker.fetch(req("/comments/addressed", { method: "POST", auth: KEY, body: { thread: "home:en:home", id: comment.id, date: "2026-11-30" } }), env(kv))).status, 401, "no secret = no admin");
  const ok = await mark(KEY);
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).comment.addressedAt, "2026-11-30");
  const all = await (await worker.fetch(req("/comments/all"), adminEnv(kv))).json();
  assert.equal(all.threads[0].comments[0].addressedAt, "2026-11-30");
  const reopen = await mark(KEY, null);
  assert.equal((await reopen.json()).comment.addressedAt, undefined);
  const missing = await worker.fetch(req("/comments/addressed", { method: "POST", auth: KEY, body: { thread: "home:en:home", id: "nope", date: null } }), adminEnv(kv));
  assert.equal(missing.status, 404);
  assert.equal((await mark(KEY, "2026-02-31")).status, 400);
});

test("GET /comments/admin checks the key; preflight allows Authorization", async () => {
  const kv = fakeKV();
  assert.equal((await worker.fetch(req("/comments/admin", { auth: KEY }), adminEnv(kv))).status, 200);
  assert.equal((await worker.fetch(req("/comments/admin", { auth: "nope" }), adminEnv(kv))).status, 401);
  assert.equal((await worker.fetch(req("/comments/admin", { method: "POST", auth: KEY }), adminEnv(kv))).status, 405);
  const pre = await worker.fetch(req("/comments/addressed", { method: "OPTIONS" }), adminEnv(kv));
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get("Access-Control-Allow-Headers"), /Authorization/);
});
