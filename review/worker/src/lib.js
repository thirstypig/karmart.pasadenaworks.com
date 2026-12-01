// Validation for review comments. Kept apart from index.js because the
// Workers runtime accepts only handlers as named exports of the main module.

// "<page>:<lang>:<route>", lowercase slugs: home:en:home, p-1234567890:en:home, c-all-p2:en:home.
const SLUG = "[a-z0-9]+(?:-[a-z0-9]+)*";
export const THREAD_RE = new RegExp(`^${SLUG}:${SLUG}:${SLUG}$`);
export const MAX_THREAD = 80;
export const MAX_TEXT = 2000;
export const MAX_NAME = 60;
export const MAX_BODY = 8192;
export const MAX_PER_THREAD = 500;

export function validThread(t) {
  return typeof t === "string" && t.length <= MAX_THREAD && THREAD_RE.test(t);
}

const pct = v => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100;

// Returns { comment } or { error }. id and createdAt come from the caller so tests are deterministic.
export function parseComment(body, { id, createdAt }) {
  if (!body || typeof body !== "object") return { error: "Body must be a JSON object" };
  if (!validThread(body.thread)) return { error: "Invalid thread" };
  // Reviewer name: required, so the team can tell who asked for what. Not verified.
  const name = typeof body.name === "string" ? body.name.trim().replace(/\s+/g, " ") : "";
  if (!name) return { error: "Add your name first" };
  if (name.length > MAX_NAME) return { error: `Name is longer than ${MAX_NAME} characters` };
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) return { error: "Comment is empty" };
  if (text.length > MAX_TEXT) return { error: `Comment is longer than ${MAX_TEXT} characters` };
  const hasX = body.xPercent !== undefined && body.xPercent !== null;
  const hasY = body.yPercent !== undefined && body.yPercent !== null;
  if (hasX !== hasY) return { error: "A pin needs both xPercent and yPercent" };
  const comment = { id, name, text, createdAt };
  if (hasX) {
    if (!pct(body.xPercent) || !pct(body.yPercent)) return { error: "Pin position must be 0–100" };
    comment.xPercent = Math.round(body.xPercent * 100) / 100;
    comment.yPercent = Math.round(body.yPercent * 100) / 100;
  }
  return { comment };
}

export const newestFirst = list => [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

// Marking a comment addressed (admin only). date = the day the fix went live on
// Shopify, "YYYY-MM-DD"; null reopens the comment. Returns { thread, id, date } or { error }.
const DAY_MS = 86400000;
export function parseAddressed(body, now = Date.now()) {
  if (!body || typeof body !== "object") return { error: "Body must be a JSON object" };
  if (!validThread(body.thread)) return { error: "Invalid thread" };
  if (typeof body.id !== "string" || !body.id || body.id.length > 64) return { error: "Invalid comment id" };
  if (body.date === null) return { thread: body.thread, id: body.id, date: null };
  const m = typeof body.date === "string" && /^(\d{4})-(\d{2})-(\d{2})$/.exec(body.date);
  const t = m && Date.UTC(+m[1], +m[2] - 1, +m[3]);
  // Round-trip check rejects 2026-02-31; the window allows any time zone's "today".
  if (!m || new Date(t).toISOString().slice(0, 10) !== body.date) return { error: "Date must be YYYY-MM-DD" };
  if (t < Date.UTC(2024, 0, 1) || t > now + DAY_MS) return { error: "Date is out of range" };
  return { thread: body.thread, id: body.id, date: body.date };
}

// Compare the Authorization header to the ADMIN_KEY secret without an early exit.
export function isAdmin(header, key) {
  if (typeof key !== "string" || key.length < 16) return false;     // unset secret = nobody is admin
  const given = typeof header === "string" ? header.replace(/^Bearer\s+/i, "") : "";
  let diff = given.length ^ key.length;
  for (let i = 0; i < key.length; i++) diff |= (given.charCodeAt(i) || 0) ^ key.charCodeAt(i);
  return diff === 0;
}
