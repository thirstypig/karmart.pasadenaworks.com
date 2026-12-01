"""Review feature for the KARMART staging copy: feedback panel, pins, optional gate.

Self-contained module. Code outside review/ uses only the names in __all__:

    review.head_tags(path, product_ids)          -> HTML to inject before </head>
    review.copy_assets(out_dir, pages, product_ids)
        -> writes /review/ into the site: the browser scripts, the all-comments page
           (/review/, from all.html) and threads.json (thread key -> page).
           pages = [{"path", "file", "title"}, ...] as build.py wrote them.

Everything else about comments lives here: the Worker URL, thread keys, the browser
scripts (overlay.js, gate.js), the banner hint, and the Worker itself (worker/).
Removing the feature = delete this folder, the import, and those calls.

Boundary (enforced by tests/test_boundary.py): code outside review/ may use only the
names in __all__, may not import review submodules, and may not mention the Worker URL
or the browser scripts.
"""
import hashlib, json, os, re, shutil

__all__ = ["head_tags", "copy_assets"]

API = "https://karmart-review.jimmyc316.workers.dev"   # review/worker, KV: karmart-review-COMMENTS
SALT = "karmart-preview:"
# Passphrase gate (courtesy lock, NOT security: the hash ships in every page and the
# static HTML is public). Only the salted SHA-256 is committed, since the repo is public.
# Change it: KM_PASSPHRASE=newword python3 -c 'import review; print(review._hash())'
# and paste the result below. KM_PASSPHRASE at build time overrides it.
GATE_HASH = "9a50adf86988f139c0dd383e4fd0e155b5ede3235c382336f126a6f71f84db5d"
ASSETS = ("gate.js", "overlay.js")
HERE = os.path.dirname(os.path.abspath(__file__))
# Hint appended to the host's staging banner by overlay.js (absent banner = no hint).
NOTE = {"target": "#km-staging-bar", "text": "Use the yellow Feedback tab to comment."}


def page_key(path, product_ids=None):
    """Page slug for a store path. The overlay turns it into "<page>:en:home", which must
    match the Worker's THREAD_RE (worker/src/lib.js): lowercase slug, <= 24 chars."""
    if path == "/":
        return "home"
    if path.startswith("/products/"):
        h = path.split("/")[-1]
        pid = (product_ids or {}).get(h) or hashlib.md5(h.encode()).hexdigest()
        return "p-" + str(pid)[-10:]
    if path.startswith("/collections"):
        h = path.split("/")[-1].replace("?page=", "-p") or "list"
        if h == "collections":
            h = "list"
        return ("c-" + h)[:24].rstrip("-")
    return path.strip("/").split("/")[-1][:24].rstrip("-")


def thread(path, product_ids=None):
    """Full Worker thread key for a page, as overlay.js computes it."""
    return f"{page_key(path, product_ids)}:en:home"


def _hash(passphrase=None):
    word = passphrase if passphrase is not None else os.environ.get("KM_PASSPHRASE", "")
    return hashlib.sha256((SALT + word).encode()).hexdigest() if word else GATE_HASH


def head_tags(path, product_ids=None):
    cfg = {"api": API, "page": page_key(path, product_ids), "note": NOTE}
    gate = ""
    if _hash():
        cfg["hash"] = _hash()
        gate = '<script src="/review/gate.js"></script>\n'
    return (f"<script>window.KARMART_REVIEW={json.dumps(cfg)};</script>\n"
            + gate + '<script src="/review/overlay.js" defer></script>\n')


def page_url(file):
    """Site URL for a written file: "products/x.html" -> "/products/x", "index.html" -> "/"."""
    stem = file[:-5] if file.endswith(".html") else file
    if stem == "index":
        return "/"
    return "/" + (stem[:-len("index")] if stem.endswith("/index") else stem)


def short_title(title):
    """Drop Shopify's trailing " – <store>" (en dash) from a page title; keep "|" and "-" in names."""
    return re.sub(r"\s+–\s+[^–]+$", "", title).strip() or title


def threads_index(pages, product_ids=None):
    """thread key -> {url, path, title} for every built page (used by the all-comments page)."""
    return {thread(p["path"], product_ids): {"url": page_url(p["file"]), "path": p["path"], "title": short_title(p["title"])}
            for p in pages}


def copy_assets(out_dir, pages, product_ids=None):
    dst = os.path.join(out_dir, "review")
    os.makedirs(dst, exist_ok=True)
    for f in ASSETS:
        shutil.copyfile(os.path.join(HERE, f), os.path.join(dst, f))
    index = threads_index(pages, product_ids)
    with open(os.path.join(dst, "threads.json"), "w") as f:
        json.dump(index, f, indent=1, ensure_ascii=False)
    # JSON inside <script>: escape "<" so a page title can never close the tag.
    cfg = json.dumps({"api": API, "pages": index}, ensure_ascii=False).replace("<", "\\u003c")
    gate = (f'<script>window.KARMART_REVIEW={json.dumps({"hash": _hash()})};</script>\n'
            '<script src="/review/gate.js"></script>') if _hash() else ""
    with open(os.path.join(HERE, "all.html"), encoding="utf-8") as f:
        page = f.read().replace("__GATE__", gate).replace("__CONFIG__", cfg)
    with open(os.path.join(dst, "index.html"), "w", encoding="utf-8") as f:
        f.write(page)
