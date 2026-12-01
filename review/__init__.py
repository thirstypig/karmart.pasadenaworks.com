"""Review feature for the KARMART staging copy: feedback panel, pins, optional gate.

Self-contained module. Code outside review/ uses only the names in __all__:

    review.head_tags(path, product_ids)  -> HTML to inject before </head>
    review.copy_assets(out_dir)          -> writes /review/*.js into the site

    review.thread(path, product_ids)     -> Worker thread key (for site/manifest.json)

Everything else about comments lives here: the Worker URL, thread keys, the browser
scripts (overlay.js, gate.js), the banner hint, and the Worker itself (worker/).
Removing the feature = delete this folder, the import, and those calls.

Boundary (enforced by tests/test_boundary.py): code outside review/ may use only the
names in __all__, may not import review submodules, and may not mention the Worker URL
or the browser scripts.
"""
import hashlib, json, os, shutil

__all__ = ["head_tags", "copy_assets", "thread"]

API = "https://karmart-review.jimmyc316.workers.dev"   # review/worker, KV: karmart-review-COMMENTS
PASSPHRASE = os.environ.get("KM_PASSPHRASE", "")         # empty = no gate (courtesy lock, not security)
SALT = "karmart-preview:"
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


def head_tags(path, product_ids=None):
    cfg = {"api": API, "page": page_key(path, product_ids), "note": NOTE}
    gate = ""
    if PASSPHRASE:
        cfg["hash"] = hashlib.sha256((SALT + PASSPHRASE).encode()).hexdigest()
        gate = '<script src="/review/gate.js"></script>\n'
    return (f"<script>window.KARMART_REVIEW={json.dumps(cfg)};</script>\n"
            + gate + '<script src="/review/overlay.js" defer></script>\n')


def copy_assets(out_dir):
    dst = os.path.join(out_dir, "review")
    os.makedirs(dst, exist_ok=True)
    for f in ASSETS:
        shutil.copyfile(os.path.join(HERE, f), os.path.join(dst, f))
