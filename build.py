#!/usr/bin/env python3
"""Build a static staging copy of karmart.shop for copy review at karmart.pasadenaworks.com.

- Fetches every live page (home, collections incl. pagination, products, contact, privacy).
- Keeps the live theme's CSS/JS and images (served from karmart.shop / cdn.shopify.com).
- Strips analytics/pixels, disables cart + checkout, adds noindex and a staging banner.
- Injects the review feature module (see review/__init__.py).

Usage: python3 build.py            (writes ./site)
       python3 build.py --refresh  (re-download everything, ignore cache)

Theme: THEME_ID below (or env STAGING_THEME_ID) = copy that UNPUBLISHED Shopify theme
instead of the live one, so the team reviews changes before customers see them.
Empty = the live theme. Store content (products, prices, descriptions) is shared by all
themes, so it is always the live content either way.
"""
import hashlib, html, json, os, re, sys, subprocess, time

import review  # self-contained feature module: see review/__init__.py

LIVE = "https://karmart.shop"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "site")
CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".cache")
REFRESH = "--refresh" in sys.argv
# Shopify theme to copy. "" = live theme. IDs: Shopify admin > Online Store > Themes
# (the number in a theme's Customize/Preview URL).
THEME_ID = os.environ.get("STAGING_THEME_ID", "").strip()
JAR = os.path.join(CACHE, f"preview-{THEME_ID}.cookies")
THEME_RE = re.compile(r'Shopify\.theme = \{"name":"((?:[^"\\]|\\.)*)","id":(\d+)')

def prime_preview():
    """A theme preview is a session cookie: request ?preview_theme_id once (Shopify answers
    302 or even 500 here; only the cookie matters), then send the cookie with every fetch."""
    os.makedirs(CACHE, exist_ok=True)
    if os.path.exists(JAR):
        os.remove(JAR)
    subprocess.run(["curl", "-s", "-o", "/dev/null", "-c", JAR, "-b", JAR,
                    f"{LIVE}/?preview_theme_id={THEME_ID}"], capture_output=True)

def get(path):
    os.makedirs(CACHE, exist_ok=True)
    key = os.path.join(CACHE, hashlib.md5((THEME_ID + path).encode()).hexdigest())
    if os.path.exists(key) and not REFRESH:
        return open(key, encoding="utf-8").read()
    html_page = not path.endswith(".json") and ".json?" not in path
    preview = bool(THEME_ID) and html_page
    if preview and not os.path.exists(JAR):
        prime_preview()
    cookies = ["-b", JAR, "-c", JAR] if preview else []
    # Shopify throttles bursts (and CI runners share IPs): retry with backoff before giving up.
    for wait in (2, 5, 15, 30, None):
        r = subprocess.run(["curl", "-sL", "--fail", *cookies, "-w", "\n%{http_code}", LIVE + path], capture_output=True)
        body, _, code = r.stdout.decode("utf-8", "replace").rpartition("\n")
        if r.returncode == 0:
            break
        if wait is None:
            raise RuntimeError(f"fetch failed {path} (HTTP {code or '?'}) after retries")
        print(f"  retry {path}: HTTP {code or '?'}, waiting {wait}s", file=sys.stderr)
        time.sleep(wait)
    txt = body
    if preview:
        # Never ship the live theme by mistake: if the preview session lapsed, re-prime once.
        m = THEME_RE.search(txt)
        if not m or m.group(2) != THEME_ID:
            if not getattr(get, "reprimed", False):
                get.reprimed = True
                prime_preview()
                return get(path)
            raise RuntimeError(f"{path}: got theme {m.group(2) if m else '?'}, wanted preview theme {THEME_ID}")
    open(key, "w", encoding="utf-8").write(txt)
    time.sleep(0.4)  # be polite to the live store
    return txt

def all_products():
    out, page = [], 1
    while True:
        batch = json.loads(get(f"/products.json?limit=250&page={page}"))["products"]
        if not batch: return out
        out += batch; page += 1

def all_collections():
    return json.loads(get("/collections.json?limit=250"))["collections"]

# ---------- page list ----------
products = all_products()
collections = all_collections()
coll_handles = ["all"] + [c["handle"] for c in collections if c["handle"] != "frontpage"]

pages = {"/": "index.html", "/collections": "collections/index.html",
         "/pages/contact": "pages/contact.html", "/policies/privacy-policy": "policies/privacy-policy.html"}
for p in products:
    pages[f"/products/{p['handle']}"] = f"products/{p['handle']}.html"

# collections + their pagination (discovered from the HTML)
coll_pages = {}
for h in coll_handles:
    first = get(f"/collections/{h}")
    pages[f"/collections/{h}"] = f"collections/{h}.html"
    nums = {int(n) for n in re.findall(rf'/collections/{re.escape(h)}\?page=(\d+)', first)}
    for n in sorted(nums):
        if n > 1:
            pages[f"/collections/{h}?page={n}"] = f"collections/{h}-page-{n}.html"

product_ids = {p["handle"]: p["id"] for p in products}

# ---------- transforms ----------
STRIP_SCRIPT = re.compile(r"<script\b[^>]*>(?:(?!</script>).)*?(trekkie|monorail|web-pixels|webPixelsManager|ShopifyAnalytics|shop_events|shopify-perf-kit|boomerang|PreviewBarInjector|consent-tracking|shop\.app/checkouts|shopify_pay|ShopifyPay|pay\.shopify|shop-js|captcha)(?:(?!</script>).)*?</script>", re.S | re.I)
STRIP_SRC = re.compile(r"<script\b[^>]*src=\"[^\"]*(web-pixels|trekkie|perf-kit|shop-js|shopify_pay|portable-wallets|captcha|storefront/load_feature)[^\"]*\"[^>]*>\s*</script>", re.I)
STRIP_PRELOAD = re.compile(r"<script\b[^>]*src=\"[^\"]*/checkouts/internal/preloads[^\"]*\"[^>]*>\s*</script>", re.I)
STRIP_LINK = re.compile(r"<link\b[^>]*(rel=\"(?:preconnect|dns-prefetch)\"[^>]*monorail|shop\.app)[^>]*>", re.I)

def rewrite_links(doc):
    # /collections/<c>/products/<p> -> /products/<p>
    doc = re.sub(r'href="/collections/[^"/?#]+/products/([^"?#]+)[^"]*"', r'href="/products/\1"', doc)
    # pagination ?page=N -> -page-N
    doc = re.sub(r'href="/collections/([^"?#]+)\?page=1"', r'href="/collections/\1"', doc)
    doc = re.sub(r'href="/collections/([^"?#]+)\?page=(\d+)"', r'href="/collections/\1-page-\2"', doc)
    # product variant / tracking query strings -> clean product URL
    doc = re.sub(r'href="/products/([^"?#]+)\?[^"]*"', r'href="/products/\1"', doc)
    # absolute links to the live domain -> site-relative
    doc = re.sub(r'href="https?://(?:www\.)?karmart\.shop(/[^"]*)"', r'href="\1"', doc)
    # theme assets stay on the live CDN
    doc = doc.replace('="/cdn/', '="https://karmart.shop/cdn/').replace("url(/cdn/", "url(https://karmart.shop/cdn/")
    doc = doc.replace('"//karmart.shop/cdn/', '"https://karmart.shop/cdn/')
    return doc

_home = THEME_RE.search(get("/"))
THEME_NAME = json.loads(f'"{_home.group(1)}"') if _home else "live"
# Kept short: on a phone every extra word is another line pushing the store down.
SHOWING = f" Unpublished theme \u201c{html.escape(THEME_NAME)}\u201d (not live)." if THEME_ID else ""
BANNER = ('<div id="km-staging-bar" role="note" style="position:relative;z-index:50;background:#ffd84d;color:#1d1600;'
          'font:600 13px/1.4 system-ui,sans-serif;text-align:center;padding:8px 12px">'
          f'STAGING COPY for review. Cart is disabled.{SHOWING}</div>')

DISABLE_JS = """<script>
/* Staging: no cart, no checkout, no account. */
document.addEventListener('submit',function(e){var a=(e.target.getAttribute('action')||'');
 if(/cart|checkout|account|contact|customer/.test(a)){e.preventDefault();alert('Staging copy: forms are disabled.');}},true);
document.addEventListener('click',function(e){var l=e.target.closest&&e.target.closest('a[href]');if(!l)return;
 var h=l.getAttribute('href')||'';if(/^\\/(cart|checkout|account)/.test(h)||/shop\\.app|checkout\\.shopify/.test(h)){e.preventDefault();}},true);
</script>"""

# Per-request values (request id, session/visitor ids) change on every fetch. Stripping them
# keeps rebuilds byte-identical when the store hasn't changed, so the daily job only commits real changes.
STRIP_VOLATILE = [
    re.compile(r'<script id="__st">.*?</script>', re.S),
    re.compile(r'<meta name="shopify-[ys]"[^>]*>'),
    re.compile(r'<meta name="request-id"[^>]*>'),
    # Shopify analytics beacon; served to some requests and not others.
    re.compile(r'<script data-source-attribution="shopify\.event_observer\.bootstrap">.*?</script>', re.S),
    # Theme-editor live reload, present only on preview pages; useless (and noisy) on a static copy.
    re.compile(r'<script id="hot-reload-client"[^>]*>\s*</script>'),
]

def transform(doc, path):
    # Drop volatile tags, and any line left holding nothing but them (Shopify sometimes puts
    # two on one line), so their presence/absence leaves no trace in the output.
    for rx in STRIP_VOLATILE:
        doc = rx.sub("\x00", doc)
    doc = re.sub(r"\n[ \t]*\x00[\x00 \t]*(?=\n)", "", doc).replace("\x00", "")
    doc = STRIP_SCRIPT.sub("", doc)
    doc = STRIP_SRC.sub("", doc)
    doc = STRIP_LINK.sub("", doc)
    doc = STRIP_PRELOAD.sub("", doc)
    doc = re.sub(r"<script[^>]*>[^<]*checkouts/internal/preloads[^<]*</script>", "", doc)
    # Stripped tags come and go between fetches and leave blank lines of varying count:
    # collapse blank runs in <head> so a rebuild of an unchanged store is byte-identical.
    head, sep, rest = doc.partition("</head>")
    doc = re.sub(r"\n(?:[ \t]*\n){2,}", "\n\n", head) + sep + rest
    doc = re.sub(r'<meta name="robots"[^>]*>', "", doc)
    doc = re.sub(r'<link rel="canonical"[^>]*>', "", doc)
    doc = rewrite_links(doc)
    doc = doc.replace("</head>", '<meta name="robots" content="noindex,nofollow">\n'
                      + review.head_tags(path, product_ids) + DISABLE_JS + "\n</head>", 1)
    doc = re.sub(r"(<body\b[^>]*>)", r"\1" + BANNER, doc, count=1)
    return doc

# ---------- write ----------
os.makedirs(OUT, exist_ok=True)
manifest = []
for path, rel in pages.items():
    doc = transform(get(path), path)
    dst = os.path.join(OUT, rel)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    open(dst, "w", encoding="utf-8").write(doc)
    t = re.search(r"<title>(.*?)</title>", doc, re.S | re.I)
    manifest.append({"path": path, "file": rel, "title": " ".join(html.unescape(t.group(1)).split()) if t else path})

review.copy_assets(OUT, manifest, product_ids)

open(os.path.join(OUT, "CNAME"), "w").write("karmart.pasadenaworks.com\n")
open(os.path.join(OUT, ".nojekyll"), "w").write("")
open(os.path.join(OUT, "robots.txt"), "w").write("User-agent: *\nDisallow: /\n")
open(os.path.join(OUT, "404.html"), "w").write(
    '<!doctype html><meta name="robots" content="noindex"><title>Not in staging</title>'
    '<p style="font:16px system-ui;padding:40px">This page is not part of the staging copy. <a href="/">Back to home</a></p>')
json.dump(manifest, open(os.path.join(OUT, "manifest.json"), "w"), indent=1)
print(f"wrote {len(manifest)} pages to {OUT}")
