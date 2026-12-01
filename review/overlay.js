// Review overlay for the KARMART staging copy: a feedback sidebar and click-to-place
// pins, stored by the karmart-review Worker (review/worker/). Injected into
// every staging page by build.py via review.head_tags().
//
// Comments are untrusted input: they are rendered with textContent only.
// Addressed comments (addressedAt set by an admin on /review/) are hidden here;
// /review/ keeps the full history.
(function () {
  /**
   * The Worker key for this view's comments: "<page>:<lang>:<route>", e.g. "index:en:portal".
   * One thread per page, language and route: a translation lays the route out
   * differently, so its pins would not line up with the English ones.
   * Must match the Worker's THREAD_RE: three lowercase slugs.
   *
   * @param {string}   page    file name without ".html" ("index" for "/" and "/index.html")
   * @param {string}   lang    <html lang>: "en", "zh-Hant", "zh-Hans"…
   * @param {string}   hash    location.hash as-is: "", "#", "#portal", "#Portal", "#nope"…
   * @param {string[]} routes  the page's real routes (data-route values), e.g. ["home", "portal", …]
   * @returns {string}
   */
  function threadKey(page, lang, hash, routes) {
    const slug = (s, fallback) => {
      const out = String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24).replace(/-+$/, "");
      return out || fallback;
    };
    // Mirror the router (show() in index.html): an exact route match or "home".
    // "#Portal" and "#nope" really do display home, so that's where their pins belong.
    const raw = String(hash || "").replace(/^#/, "");
    const route = routes.includes(raw) ? raw : "home";
    return `${slug(page, "index")}:${slug(lang, "en")}:${slug(route, "home")}`;
  }

  // Node (unit tests) gets the pure function; the browser gets the overlay.
  if (typeof document === "undefined") { module.exports = { threadKey }; return; }

  const cfg = window.KARMART_REVIEW || {};
  const OPEN_KEY = "karmart-review-open";
  const NAME_KEY = "karmart-review-name";
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };

  const STYLES = `
#vr-tab,#vr-panel,#vr-pins,#vr-hint{--vr-bg:var(--surface,#fff);--vr-ink:var(--ink,#0f1a44);--vr-muted:var(--muted,#4e5b86);
  --vr-line:var(--line,#d6dcec);--vr-brand:var(--brand,#1b39ad);--vr-on-brand:var(--on-brand,#fff);--vr-sunk:var(--sunk,#eaeef8);
  font:14px/1.5 var(--body,system-ui,sans-serif);color:var(--vr-ink)}
/* Sticky-note yellow in both themes: a color the site never uses, so the tab
   reads as a review tool and stays visible on the blue hero. Ink on it is ~13:1. */
#vr-tab{position:fixed;right:0;top:50%;transform:translateY(-50%);z-index:2147483000;writing-mode:vertical-rl;
  padding:26px 15px;border:1px solid #c9a400;border-right:0;border-radius:12px 0 0 12px;cursor:pointer;
  background:#ffd84d;color:#1d1600;font-weight:700;font-size:19px;letter-spacing:.03em;
  box-shadow:0 2px 4px rgba(0,0,0,.25),0 8px 20px rgba(0,0,0,.3)}
#vr-tab:hover{background:#ffe27a}
#vr-panel{position:fixed;top:0;right:0;bottom:0;z-index:2147483001;width:min(360px,100vw);display:flex;flex-direction:column;
  gap:10px;padding:14px;overflow:auto;background:var(--vr-bg);border-left:1px solid var(--vr-line);
  box-shadow:var(--shadow,0 8px 24px rgba(0,0,0,.15));box-sizing:border-box}
#vr-panel .vr-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
#vr-panel .vr-title{margin:0;font-weight:700;font-size:16px}
#vr-panel .vr-route{color:var(--vr-muted);font-weight:400}
#vr-panel .vr-note{margin:0;color:var(--vr-muted);font-size:13px}
#vr-panel label,.vr-pop label{font-weight:600}
#vr-panel input,.vr-pop input{font:inherit;width:100%;box-sizing:border-box;padding:7px 10px;
  border:1px solid var(--vr-line);border-radius:8px;background:var(--bg,#f5f7fc);color:var(--vr-ink)}
.vr-meta{display:block;color:var(--vr-muted);font-size:12px}
.vr-meta b{color:var(--vr-ink)}
#vr-panel textarea,.vr-pop textarea{font:inherit;width:100%;box-sizing:border-box;min-height:84px;padding:8px 10px;resize:vertical;
  border:1px solid var(--vr-line);border-radius:8px;background:var(--bg,#f5f7fc);color:var(--vr-ink)}
.vr-row{display:flex;gap:8px;flex-wrap:wrap}
.vr-btn{font:inherit;font-weight:600;padding:7px 12px;border-radius:8px;cursor:pointer;
  border:1px solid var(--vr-line);background:var(--vr-sunk);color:var(--vr-ink)}
.vr-btn.vr-primary{background:var(--vr-brand);border-color:var(--vr-brand);color:var(--vr-on-brand)}
.vr-btn:focus-visible,#vr-tab:focus-visible,.vr-pin:focus-visible{outline:3px solid var(--vr-brand);outline-offset:2px}
.vr-status{margin:0;min-height:1.5em;color:var(--vr-muted);font-size:13px}
.vr-list{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.vr-list li{padding:10px;border:1px solid var(--vr-line);border-radius:8px;background:var(--bg,#f5f7fc)}
.vr-list time{color:var(--vr-muted);font-size:12px}
.vr-text{margin:4px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}
.vr-list .vr-btn{margin-top:6px;padding:3px 8px;font-size:12px}
.vr-empty{color:var(--vr-muted)}
.vr-help{border:1px solid var(--vr-line);border-radius:8px;background:var(--bg,#f5f7fc);padding:8px 10px;font-size:13px}
.vr-help summary{cursor:pointer;font-weight:600;font-size:14px}
.vr-help ol{margin:8px 0 0;padding-left:20px;display:grid;gap:4px}
.vr-foot{margin:auto 0 0;padding-top:8px;border-top:1px solid var(--vr-line);font-size:13px}
.vr-foot a{color:var(--vr-muted)}
/* display:block!important: the store theme hides div:empty on phones, which would
   collapse this layer (0 px tall) whenever a page has no pins yet. */
#vr-pins{position:absolute;left:0;top:0;width:100%;z-index:2147482999;pointer-events:none;display:block!important}
.vr-pin{position:absolute;transform:translate(-50%,-50%);pointer-events:auto;width:28px;height:28px;border-radius:50%;
  display:grid;place-items:center;padding:0;cursor:pointer;font:700 13px/1 var(--body,system-ui,sans-serif);
  background:var(--vr-brand);color:var(--vr-on-brand);border:2px solid var(--vr-bg);box-shadow:0 0 0 1px var(--vr-brand),0 2px 6px rgba(0,0,0,.3)}
.vr-pin.vr-draft{opacity:.7}
.vr-pop{position:absolute;pointer-events:auto;width:min(280px,calc(100vw - 32px));box-sizing:border-box;display:grid;gap:8px;padding:12px;
  border-radius:10px;background:var(--vr-bg);border:1px solid var(--vr-line);box-shadow:var(--shadow,0 8px 24px rgba(0,0,0,.2))}
.vr-pop time{color:var(--vr-muted);font-size:12px}
#vr-hint{position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:2147483002;display:flex;align-items:center;gap:10px;
  max-width:calc(100vw - 32px);box-sizing:border-box;padding:8px 8px 8px 14px;border-radius:999px;
  background:var(--vr-ink);color:var(--vr-bg);box-shadow:0 4px 12px rgba(0,0,0,.25)}
#vr-hint .vr-btn{padding:4px 10px}
html.vr-placing,html.vr-placing *{cursor:crosshair!important}
html.vr-placing #vr-panel,html.vr-placing #vr-panel *,html.vr-placing #vr-hint,html.vr-placing #vr-hint *{cursor:auto!important}
/* Phones: full-width panel; smaller tab so it covers less of the page; 16px fields
   so iOS Safari doesn't zoom the page when one is focused. */
@media (max-width:640px){#vr-panel{width:100vw;border-left:0}
  #vr-tab{padding:16px 9px;font-size:15px;border-radius:10px 0 0 10px}
  #vr-panel input,#vr-panel textarea,.vr-pop input,.vr-pop textarea{font-size:16px}}
[hidden]{display:none!important}`;

  const el = (tag, props = {}, kids = []) => {
    const n = Object.assign(document.createElement(tag), props);
    for (const k of kids) n.append(k);
    return n;
  };
  // Header label: the page title minus Shopify's trailing " – <store>" (en dash only,
  // so "Body Cleanser 450ml | Scented Shower Gel" stays whole). Mirrors short_title().
  const pageLabel = () => (document.title || "").replace(/\s+–\s+[^–]+$/, "").trim() || document.title || location.pathname;
  // "Ann · Dec 1, 2026, 9:40 AM": who and when, for list items and pin popups.
  const meta = (c, prefix = "") => {
    const t = el("time", { dateTime: c.createdAt, textContent: fmt(c.createdAt) });
    return el("span", { className: "vr-meta" }, [prefix, el("b", { textContent: c.name || "Anonymous" }), " · ", t]);
  };
  const fmt = iso => {
    const d = new Date(iso);
    return isNaN(d) ? "" : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  };

  function mount() {
    const pageName = cfg.page || (location.pathname.split("/").pop() || "index").replace(/\.html?$/, "") || "index";
    const routes = [...document.querySelectorAll("[data-route]")].map(n => n.dataset.route);
    const currentThread = () => threadKey(pageName, document.documentElement.lang, location.hash, routes);

    document.head.append(el("style", { textContent: STYLES }));

    // ---------- DOM ----------
    const tab = el("button", { id: "vr-tab", type: "button" });
    tab.setAttribute("aria-controls", "vr-panel");
    const closeBtn = el("button", { type: "button", className: "vr-btn", textContent: "Close" });
    closeBtn.setAttribute("aria-label", "Close feedback");
    const routeLabel = el("span", { className: "vr-route" });
    const nameInput = el("input", { id: "vr-name", type: "text", maxLength: 60, autocomplete: "name", value: store.get(NAME_KEY) || "" });
    const text = el("textarea", { id: "vr-text", maxLength: 2000 });
    const addBtn = el("button", { type: "submit", className: "vr-btn vr-primary", textContent: "Add comment" });
    const pinBtn = el("button", { type: "button", className: "vr-btn", textContent: "Pin on page" });
    const status = el("p", { className: "vr-status" });
    status.setAttribute("role", "status");
    const list = el("ol", { className: "vr-list" });
    list.setAttribute("aria-label", "Comments on this page, newest first");
    const form = el("form", {}, [
      el("label", { htmlFor: "vr-name", textContent: "Your name" }), nameInput,
      el("label", { htmlFor: "vr-text", textContent: "Comment on this page" }), text,
      el("div", { className: "vr-row" }, [addBtn, pinBtn]),
    ]);
    form.style.cssText = "display:grid;gap:6px";
    // Open on a first visit (no name saved yet), collapsed after that.
    const help = el("details", { className: "vr-help", open: !store.get(NAME_KEY) }, [
      el("summary", { textContent: "How to give feedback" }),
      el("ol", {}, [
        "Enter your name. It is saved in this browser.",
        "For the whole page, type a comment and press Add comment.",
        "For one spot, press Pin on page, then click the exact place.",
        "Be specific: quote the current wording and write what it should say.",
        "When a fix is live on the store, the comment is marked addressed and leaves this page. The full list keeps it with both dates.",
      ].map(t => el("li", { textContent: t }))),
    ]);
    const panel = el("aside", { id: "vr-panel", hidden: true }, [
      el("div", { className: "vr-head" }, [el("p", { className: "vr-title" }, ["Feedback ", routeLabel]), closeBtn]),
      el("p", { className: "vr-note", textContent: "Everyone with the staging passphrase can read these comments." }),
      help, form, status, list,
      el("p", { className: "vr-foot" }, [el("a", { href: "/review/", textContent: "All feedback, including addressed" })]),
    ]);
    panel.setAttribute("aria-label", "Review feedback");
    const layer = el("div", { id: "vr-pins" });
    const hint = el("div", { id: "vr-hint", hidden: true }, [
      el("span", { textContent: "Click the page to place a pin. Esc cancels." }),
      el("button", { type: "button", className: "vr-btn", textContent: "Cancel" }),
    ]);
    hint.setAttribute("role", "status");
    document.body.append(layer, tab, panel, hint);

    // ---------- state ----------
    let thread = currentThread();
    let comments = [];
    let loadSeq = 0;
    let placing = false;
    let pop = null;           // open composer/viewer element

    // ---------- layer sizing: pins are % of the full document ----------
    function sizeLayer() {
      layer.style.height = "0px";
      const de = document.documentElement;
      layer.style.height = de.scrollHeight + "px";
      layer.style.width = de.scrollWidth + "px";
    }
    new ResizeObserver(() => sizeLayer()).observe(document.body);
    addEventListener("resize", sizeLayer);

    // ---------- open / close ----------
    function setOpen(open, focus = true) {
      panel.hidden = !open;
      tab.hidden = open;
      tab.setAttribute("aria-expanded", String(open));
      store.set(OPEN_KEY, open ? "1" : "0");
      if (focus) (open ? (nameInput.value.trim() ? text : nameInput) : tab).focus();
    }
    tab.addEventListener("click", () => setOpen(true));
    closeBtn.addEventListener("click", () => setOpen(false));

    // ---------- API ----------
    async function api(path, init) {
      if (!cfg.api) throw new Error("Comments aren't connected yet (no endpoint configured).");
      const res = await fetch(cfg.api.replace(/\/$/, "") + path, init);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
      return body;
    }
    async function load() {
      const seq = ++loadSeq;
      thread = currentThread();
      comments = [];
      status.textContent = "Loading…";
      render();
      try {
        const body = await api(`/comments?thread=${encodeURIComponent(thread)}`);
        if (seq !== loadSeq) return;                 // the route changed meanwhile
        comments = Array.isArray(body.comments) ? body.comments : [];
        status.textContent = "";
      } catch (err) {
        if (seq !== loadSeq) return;
        status.textContent = err.message;
      }
      render();
    }
    // Remembered per browser; changing it in either form updates both.
    function useName(value) {
      const name = String(value || "").trim();
      if (name) { store.set(NAME_KEY, name); nameInput.value = name; }
      return name;
    }
    async function post(fields) {
      const body = await api("/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ thread, name: store.get(NAME_KEY) || "", ...fields }),
      });
      comments.unshift(body.comment);
      render();
      return body.comment;
    }

    // ---------- render ----------
    function pinNumbers() {
      // Oldest pin is 1, counting addressed pins too, so numbers stay put as comments
      // arrive or get addressed, and match the numbers on /review/.
      const pinned = comments.filter(c => typeof c.xPercent === "number")
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      return new Map(pinned.map((c, i) => [c.id, i + 1]));
    }
    function render() {
      const open = comments.filter(c => !c.addressedAt);
      tab.textContent = `Feedback (${open.length})`;
      routeLabel.textContent = "· " + pageLabel();
      const nums = pinNumbers();

      list.replaceChildren();
      if (!open.length) list.append(el("li", { className: "vr-empty", textContent: comments.length ? "Every comment on this page has been addressed." : "No comments on this page yet." }));
      for (const c of open) {
        const li = el("li", {}, [meta(c), el("p", { className: "vr-text", textContent: c.text })]);
        if (nums.has(c.id)) {
          const show = el("button", { type: "button", className: "vr-btn", textContent: `Show pin ${nums.get(c.id)}` });
          show.addEventListener("click", () => showPin(c));
          li.append(show);
        }
        list.append(li);
      }

      layer.querySelectorAll(".vr-pin:not(.vr-draft)").forEach(n => n.remove());
      for (const c of open) {
        if (!nums.has(c.id)) continue;
        const n = nums.get(c.id);
        const pin = el("button", { type: "button", className: "vr-pin", textContent: String(n) });
        pin.dataset.id = c.id;
        pin.style.left = c.xPercent + "%";
        pin.style.top = c.yPercent + "%";
        pin.setAttribute("aria-label", `Pin ${n} by ${c.name || "Anonymous"}: ${c.text.slice(0, 80)}`);
        pin.addEventListener("click", e => { e.stopPropagation(); openViewer(c, n); });
        layer.append(pin);
      }
      sizeLayer();
    }

    // ---------- popups (never alert/prompt/confirm: they freeze CDP sessions) ----------
    function closePop() {
      if (!pop) return;
      pop.remove();
      pop = null;
      layer.querySelectorAll(".vr-draft").forEach(n => n.remove());
    }
    function placePop(node, xPct, yPct) {
      closePop();
      pop = node;
      const w = layer.offsetWidth, h = layer.offsetHeight;
      const x = (xPct / 100) * w, y = (yPct / 100) * h;
      // Open beside the pin, kept inside the page's width.
      node.style.left = Math.max(8, Math.min(x + 18, w - Math.min(280, w - 32) - 8)) + "px";
      node.style.top = y + 18 + "px";
      layer.append(node);
    }
    function openViewer(c, n) {
      const close = el("button", { type: "button", className: "vr-btn", textContent: "Close" });
      const node = el("div", { className: "vr-pop" }, [
        meta(c, `Pin ${n} · `),
        el("p", { className: "vr-text", textContent: c.text }),
        el("div", { className: "vr-row" }, [close]),
      ]);
      node.setAttribute("role", "dialog");
      node.setAttribute("aria-label", `Pin ${n}`);
      close.addEventListener("click", closePop);
      placePop(node, c.xPercent, c.yPercent);
      close.focus();
    }
    function showPin(c) {
      const pin = layer.querySelector(`.vr-pin[data-id="${CSS_ESCAPE(c.id)}"]`);
      if (!pin) return;
      pin.scrollIntoView({ block: "center", behavior: "smooth" });
      openViewer(c, Number(pin.textContent));
    }
    const CSS_ESCAPE = s => (window.CSS && window.CSS.escape ? window.CSS.escape(s) : String(s).replace(/[^\w-]/g, "\\$&"));

    function openComposer(xPct, yPct) {
      const draft = el("span", { className: "vr-pin vr-draft", textContent: "+" });
      draft.style.left = xPct + "%";
      draft.style.top = yPct + "%";
      const who = el("input", { id: "vr-pin-name", type: "text", maxLength: 60, autocomplete: "name", value: store.get(NAME_KEY) || "" });
      const area = el("textarea", { id: "vr-pin-text", maxLength: 2000 });
      const save = el("button", { type: "submit", className: "vr-btn vr-primary", textContent: "Save pin" });
      const cancel = el("button", { type: "button", className: "vr-btn", textContent: "Cancel" });
      const msg = el("p", { className: "vr-status" });
      msg.setAttribute("role", "status");
      const node = el("form", { className: "vr-pop" }, [
        el("label", { htmlFor: "vr-pin-name", textContent: "Your name" }), who,
        el("label", { htmlFor: "vr-pin-text", textContent: "Pin comment" }), area,
        el("div", { className: "vr-row" }, [save, cancel]), msg,
      ]);
      cancel.addEventListener("click", closePop);
      node.addEventListener("submit", async e => {
        e.preventDefault();
        if (!useName(who.value)) { msg.textContent = "Add your name first."; who.focus(); return; }
        if (!area.value.trim()) { msg.textContent = "Write a comment first."; area.focus(); return; }
        save.disabled = true;
        msg.textContent = "Saving…";
        try {
          await post({ text: area.value, xPercent: xPct, yPercent: yPct });
          closePop();
        } catch (err) {
          msg.textContent = err.message;
          save.disabled = false;
        }
      });
      placePop(node, xPct, yPct);
      layer.append(draft);
      (who.value ? area : who).focus();
    }

    // ---------- placement mode ----------
    function onPlaceClick(e) {
      if (e.target.closest("#vr-panel, #vr-tab, #vr-hint, .vr-pop")) return;
      // Capture phase + preventDefault: a click on a real link or button places
      // the pin instead of navigating or submitting.
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      const de = document.documentElement;
      const x = Math.min(100, Math.max(0, (e.pageX / de.scrollWidth) * 100));
      const y = Math.min(100, Math.max(0, (e.pageY / de.scrollHeight) * 100));
      stopPlacing();
      openComposer(x, y);
    }
    const panelCoversPage = () => matchMedia("(max-width:640px)").matches;
    function startPlacing() {
      closePop();
      // On a phone the panel fills the screen: get it out of the way so the page can be tapped.
      if (panelCoversPage()) setOpen(false, false);
      placing = true;
      document.documentElement.classList.add("vr-placing");
      hint.hidden = false;
      document.addEventListener("click", onPlaceClick, true);
    }
    function stopPlacing() {
      placing = false;
      document.documentElement.classList.remove("vr-placing");
      hint.hidden = true;
      document.removeEventListener("click", onPlaceClick, true);
    }
    pinBtn.addEventListener("click", startPlacing);
    hint.querySelector("button").addEventListener("click", () => { stopPlacing(); pinBtn.focus(); });
    document.addEventListener("keydown", e => {
      if (e.key !== "Escape") return;
      if (placing) { stopPlacing(); pinBtn.focus(); }
      else if (pop) closePop();
    });

    // ---------- sidebar comment ----------
    form.addEventListener("submit", async e => {
      e.preventDefault();
      if (!useName(nameInput.value)) { status.textContent = "Add your name first."; nameInput.focus(); return; }
      if (!text.value.trim()) { status.textContent = "Write a comment first."; text.focus(); return; }
      addBtn.disabled = true;
      status.textContent = "Saving…";
      try {
        await post({ text: text.value });
        text.value = "";
        status.textContent = "Comment added.";
      } catch (err) {
        status.textContent = err.message;
      }
      addBtn.disabled = false;
    });

    // ---------- route changes ----------
    addEventListener("hashchange", () => {
      stopPlacing();
      closePop();
      if (currentThread() !== thread) load();
    });

    // The host's staging banner gets the "how to comment" hint from this module, so
    // removing review/ also removes the hint. Selector and text come from review/__init__.py.
    const bar = cfg.note && document.querySelector(cfg.note.target);
    if (bar) bar.append(" " + cfg.note.text);

    // ?feedback (used by the all-comments page) opens the panel on arrival.
    const wantOpen = new URLSearchParams(location.search).has("feedback");
    setOpen(wantOpen || store.get(OPEN_KEY) === "1", false);
    load();
  }

  const start = () => {
    if (document.documentElement.classList.contains("vr-locked")) document.addEventListener("vr-unlocked", mount, { once: true });
    else mount();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
