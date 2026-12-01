// Review comments for the KARMART staging copy (https://karmart.pasadenaworks.com).
//
//   GET  /comments?thread=home:en:home   → { comments: [...] } newest first
//   GET  /comments/all                 → { threads: [{ thread, comments }] } every page with comments
//   POST /comments {thread, name, text, xPercent?, yPercent?} → { comment }
//   GET  /comments/admin                 → 200 if Authorization: Bearer <ADMIN_KEY>, else 401
//   POST /comments/addressed {thread, id, date|null} (admin) → { comment }
//        date = day the fix went live on Shopify ("YYYY-MM-DD"); null reopens.
//        Addressed comments stay stored: the panel hides them, /review/ lists them.
//
// KV key = thread id, value = JSON array of comments. The thread regex is the
// only thing standing between a request and the rest of the namespace, so keep
// it strict. Comments can only be deleted via wrangler (see CLAUDE.md).
// ADMIN_KEY is a Worker secret (`npx wrangler secret put ADMIN_KEY`).

import { validThread, parseComment, parseAddressed, isAdmin, newestFirst, MAX_BODY, MAX_PER_THREAD } from "./lib.js";

function cors(origin, env) {
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
  if (!allowed.includes(origin)) return null;
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

const json = (data, status, headers) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });

async function readList(env, thread) {
  const raw = await env.COMMENTS.get(thread);
  if (!raw) return [];
  try { const list = JSON.parse(raw); return Array.isArray(list) ? list : []; } catch { return []; }
}

// Every thread key in the namespace (only valid thread keys; anything else is ignored).
// KV list is eventually consistent: a brand-new thread can take ~60 s to appear here.
async function readAll(env) {
  const names = [];
  let cursor;
  do {
    const page = await env.COMMENTS.list({ cursor });
    for (const k of page.keys) if (validThread(k.name)) names.push(k.name);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  const threads = await Promise.all(names.map(async thread => ({ thread, comments: newestFirst(await readList(env, thread)) })));
  return threads.filter(t => t.comments.length);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const corsHeaders = cors(request.headers.get("Origin") || "", env);
    // Browsers from any other origin get no CORS headers and are refused outright.
    // (This stops other sites, not curl: the endpoint is open by design.)
    if (!corsHeaders) return json({ error: "Origin not allowed" }, 403);
    if (url.pathname === "/comments/all") {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
      if (request.method !== "GET") return json({ error: "Method not allowed" }, 405, { ...corsHeaders, Allow: "GET, OPTIONS" });
      return json({ threads: await readAll(env) }, 200, corsHeaders);
    }
    if (url.pathname === "/comments/admin" || url.pathname === "/comments/addressed") {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
      const want = url.pathname === "/comments/admin" ? "GET" : "POST";
      if (request.method !== want) return json({ error: "Method not allowed" }, 405, { ...corsHeaders, Allow: `${want}, OPTIONS` });
      if (!isAdmin(request.headers.get("Authorization"), env.ADMIN_KEY)) return json({ error: "Admin key not accepted" }, 401, corsHeaders);
      if (want === "GET") return json({ ok: true }, 200, corsHeaders);
      const raw = await request.text();
      if (raw.length > MAX_BODY) return json({ error: "Request too large" }, 413, corsHeaders);
      let body;
      try { body = JSON.parse(raw); } catch { return json({ error: "Body must be JSON" }, 400, corsHeaders); }
      const { thread, id, date, error } = parseAddressed(body);
      if (error) return json({ error }, 400, corsHeaders);
      const list = await readList(env, thread);
      const comment = list.find(c => c.id === id);
      if (!comment) return json({ error: "Comment not found" }, 404, corsHeaders);
      if (date) comment.addressedAt = date; else delete comment.addressedAt;
      await env.COMMENTS.put(thread, JSON.stringify(list));
      return json({ comment }, 200, corsHeaders);
    }
    if (url.pathname !== "/comments") return json({ error: "Not found" }, 404, corsHeaders);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });

    if (request.method === "GET") {
      const thread = url.searchParams.get("thread");
      if (!validThread(thread)) return json({ error: "Invalid thread" }, 400, corsHeaders);
      return json({ comments: newestFirst(await readList(env, thread)) }, 200, corsHeaders);
    }

    if (request.method === "POST") {
      const raw = await request.text();
      if (raw.length > MAX_BODY) return json({ error: "Request too large" }, 413, corsHeaders);
      let body;
      try { body = JSON.parse(raw); } catch { return json({ error: "Body must be JSON" }, 400, corsHeaders); }
      const { comment, error } = parseComment(body, { id: crypto.randomUUID(), createdAt: new Date().toISOString() });
      if (error) return json({ error }, 400, corsHeaders);
      // Read-modify-write is not atomic in KV: two posts in the same instant can
      // drop one. Fine for a handful of reviewers; use a Durable Object if not.
      const list = await readList(env, body.thread);
      if (list.length >= MAX_PER_THREAD) return json({ error: "This page has too many comments" }, 409, corsHeaders);
      list.push(comment);
      await env.COMMENTS.put(body.thread, JSON.stringify(list));
      return json({ comment }, 201, corsHeaders);
    }

    return json({ error: "Method not allowed" }, 405, { ...corsHeaders, Allow: "GET, POST, OPTIONS" });
  },
};
