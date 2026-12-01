#!/usr/bin/env python3
"""Build a static staging copy of karmart.shop for copy review at karmart.pasadenaworks.com.

- Fetches every live page (home, collections incl. pagination, products, contact, privacy).
- Keeps the live theme's CSS/JS and images (served from karmart.shop / cdn.shopify.com).
- Strips analytics/pixels, disables cart + checkout, adds noindex and a staging banner.
- Injects the review gate + comment panel (reused from VIPOK, keyed per page with a km- prefix).

Usage: python3 build.py            (writes ./site)
       python3 build.py --refresh  (re-download everything, ignore cache)
"""
import hashlib, json, os, re, sys, subprocess, time, html
from urllib.parse import urlparse, parse_qs

LIVE = "https://karmart.shop"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "site")
CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".cache")
REVIEW_API = "https://vipok-review.jimmyc316.workers.dev"   # shared review Worker
PASSPHRASE = os.environ.get("KM_PASSPHRASE", "")  # empty = no gate
SALT = "karmart-preview:"
REFRESH = "--refresh" in sys.argv

def get(path):
    os.makedirs(CACHE, exist_ok=True)
    key = os.path.join(CACHE, hashlib.md5(path.encode()).hexdigest())
    if os.path.exists(key) and not REFRESH:
        return open(key, encoding="utf-8").read()
    r = subprocess.run(["curl", "-sL", "--fail", LIVE + path],
                       capture_output=True)
    if r.returncode != 0:
        raise RuntimeError(f"fetch failed {path}")
    txt = r.stdout.decode("utf-8", "replace")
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

# short, unique thread keys for the review Worker (3 slugs, each <= 24 chars)
def page_key(path):
    if path == "/": return "km-home"
    if path.startswith("/products/"):
        h = path.split("/")[-1]
        pid = next((str(p["id"]) for p in products if p["handle"] == h), hashlib.md5(h.encode()).hexdigest())
        return "km-p-" + pid[-10:]
    if path.startswith("/collections"):
        h = path.split("/")[-1].replace("?page=", "-p") or "list"
        return ("km-c-" + h)[:24]
    return ("km-" + path.strip("/").split("/")[-1])[:24]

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

BANNER = ('<div id="km-staging-bar" role="note" style="position:relative;z-index:50;background:#ffd84d;color:#1d1600;'
          'font:600 13px/1.4 system-ui,sans-serif;text-align:center;padding:8px 12px">'
          'STAGING COPY of karmart.shop for copy review. Cart and checkout are disabled here. '
          'Use the yellow Feedback tab to comment.</div>')

DISABLE_JS = """<script>
/* Staging: no cart, no checkout, no account. */
document.addEventListener('submit',function(e){var a=(e.target.getAttribute('action')||'');
 if(/cart|checkout|account|contact|customer/.test(a)){e.preventDefault();alert('Staging copy: forms are disabled.');}},true);
document.addEventListener('click',function(e){var l=e.target.closest&&e.target.closest('a[href]');if(!l)return;
 var h=l.getAttribute('href')||'';if(/^\\/(cart|checkout|account)/.test(h)||/shop\\.app|checkout\\.shopify/.test(h)){e.preventDefault();}},true);
</script>"""

def review_head(key):
    cfg = {"api": REVIEW_API, "page": key}
    if PASSPHRASE:  # optional courtesy gate; off by default
        cfg["hash"] = hashlib.sha256((SALT + PASSPHRASE).encode()).hexdigest()
    gate = '<script src="/review/gate.js"></script>\n' if PASSPHRASE else ''
    cfg = json.dumps(cfg)
    return (f'<meta name="robots" content="noindex,nofollow">\n'
            f'<script>window.KARMART_REVIEW={cfg};</script>\n'
            + gate +'<script src="/review/overlay.js" defer></script>\n')

def transform(doc, path):
    doc = STRIP_SCRIPT.sub("", doc)
    doc = STRIP_SRC.sub("", doc)
    doc = STRIP_LINK.sub("", doc)
    doc = STRIP_PRELOAD.sub("", doc)
    doc = re.sub(r"<script[^>]*>[^<]*checkouts/internal/preloads[^<]*</script>", "", doc)
    doc = re.sub(r'<meta name="robots"[^>]*>', "", doc)
    doc = re.sub(r'<link rel="canonical"[^>]*>', "", doc)
    doc = rewrite_links(doc)
    doc = doc.replace("</head>", review_head(page_key(path)) + DISABLE_JS + "\n</head>", 1)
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
    manifest.append({"path": path, "file": rel, "thread": page_key(path)})

# review scripts (KARMART copies of the VIPOK overlay)
os.makedirs(os.path.join(OUT, "review"), exist_ok=True)
src = os.path.join(os.path.dirname(os.path.abspath(__file__)), "review")
for f in ("gate.js", "overlay.js"):
    open(os.path.join(OUT, "review", f), "w").write(open(os.path.join(src, f)).read())

open(os.path.join(OUT, "CNAME"), "w").write("karmart.pasadenaworks.com\n")
open(os.path.join(OUT, ".nojekyll"), "w").write("")
open(os.path.join(OUT, "robots.txt"), "w").write("User-agent: *\nDisallow: /\n")
open(os.path.join(OUT, "404.html"), "w").write(
    '<!doctype html><meta name="robots" content="noindex"><title>Not in staging</title>'
    '<p style="font:16px system-ui;padding:40px">This page is not part of the staging copy. <a href="/">Back to home</a></p>')
json.dump(manifest, open(os.path.join(OUT, "manifest.json"), "w"), indent=1)
print(f"wrote {len(manifest)} pages to {OUT}")
