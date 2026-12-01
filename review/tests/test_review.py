"""Thread keys and head tags. Keys must pass the Worker's THREAD_RE, read from
worker/src/lib.js so the two can't drift apart."""
import json, os, re, sys, tempfile, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, ROOT)
import review  # noqa: E402

lib = open(os.path.join(ROOT, "review", "worker", "src", "lib.js")).read()
SLUG = re.search(r'const SLUG = "([^"]+)"', lib).group(1)
MAX_THREAD = int(re.search(r"MAX_THREAD = (\d+)", lib).group(1))
THREAD_RE = re.compile(f"^{SLUG}:{SLUG}:{SLUG}$")


def valid(t):
    return len(t) <= MAX_THREAD and THREAD_RE.match(t) is not None


class Keys(unittest.TestCase):
    PATHS = ["/", "/collections", "/collections/all", "/collections/all?page=2",
             "/collections/" + "x" * 40, "/products/some-handle", "/products/unknown",
             "/pages/contact", "/policies/privacy-policy"]

    def test_every_shape_is_valid_and_short(self):
        ids = {"some-handle": 5610878179}
        for p in self.PATHS:
            t = review.thread(p, ids)
            self.assertTrue(valid(t), f"{p} -> {t}")
            self.assertLessEqual(len(t.split(":")[0]), 24, p)

    def test_known_keys(self):
        self.assertEqual(review.thread("/"), "home:en:home")
        self.assertEqual(review.thread("/products/a", {"a": 5610878179}), "p-5610878179:en:home")
        self.assertEqual(review.thread("/collections/all?page=2"), "c-all-p2:en:home")
        self.assertEqual(review.thread("/collections"), "c-list:en:home")

    def test_built_threads_index_is_valid_unique_and_complete(self):
        idx_path = os.path.join(ROOT, "site", "review", "threads.json")
        man_path = os.path.join(ROOT, "site", "manifest.json")
        if not os.path.exists(idx_path):
            self.skipTest("site/ not built")
        with open(idx_path) as f:
            index = json.load(f)
        with open(man_path) as f:
            pages = json.load(f)
        self.assertEqual(len(index), len(pages), "every page needs its own thread (duplicate keys?)")
        self.assertEqual([k for k in index if not valid(k)], [])
        urls = {v["url"] for v in index.values()}
        for p in pages:  # each built file is linked from the index, and the file exists
            self.assertIn(review.page_url(p["file"]), urls, p["file"])
            self.assertTrue(os.path.exists(os.path.join(ROOT, "site", p["file"])), p["file"])


class AllCommentsPage(unittest.TestCase):
    def test_page_url(self):
        self.assertEqual(review.page_url("index.html"), "/")
        self.assertEqual(review.page_url("collections/index.html"), "/collections/")
        self.assertEqual(review.page_url("products/x.html"), "/products/x")
        self.assertEqual(review.page_url("collections/all-page-2.html"), "/collections/all-page-2")

    def test_short_title_drops_only_the_store_suffix(self):
        self.assertEqual(review.short_title("Contact – KARMART"), "Contact")
        self.assertEqual(review.short_title("Body Cleanser 450ml | Shower Gel – KARMART"), "Body Cleanser 450ml | Shower Gel")
        self.assertEqual(review.short_title("Anti-Aging Serum – KARMART"), "Anti-Aging Serum")
        self.assertEqual(review.short_title("KARMART"), "KARMART")

    def test_copy_assets_writes_page_and_escapes_script_breakouts(self):
        import tempfile
        with tempfile.TemporaryDirectory() as out:
            pages = [{"path": "/", "file": "index.html", "title": "Home </script><script>alert(1)</script> – KARMART"}]
            review.copy_assets(out, pages)
            page = open(os.path.join(out, "review", "index.html"), encoding="utf-8").read()
            self.assertNotIn("__CONFIG__", page)
            self.assertNotIn("</script><script>alert", page)
            cfg = json.loads(re.search(r"window\.KARMART_REVIEW_ALL = (\{.*?\});\n", page).group(1))
            self.assertEqual(cfg["api"], review.API)
            self.assertEqual(cfg["pages"]["home:en:home"]["url"], "/")
            for f in review.ASSETS + ("threads.json",):
                self.assertTrue(os.path.exists(os.path.join(out, "review", f)), f)


class HeadTags(unittest.TestCase):
    def test_config_and_scripts(self):
        html = review.head_tags("/")
        cfg = json.loads(re.search(r"window\.KARMART_REVIEW=(\{.*?\});", html).group(1))
        self.assertEqual(cfg["api"], review.API)
        self.assertEqual(cfg["page"], "home")
        self.assertEqual(cfg["note"]["target"], "#km-staging-bar")
        self.assertIn("/review/overlay.js", html)
        # Gate is on by default (committed hash); the gate script loads before the overlay.
        self.assertEqual(cfg["hash"], review._hash())
        self.assertRegex(review.GATE_HASH, r"^[0-9a-f]{64}$")
        self.assertLess(html.index("/review/gate.js"), html.index("/review/overlay.js"))

    def test_all_comments_page_is_gated_too(self):
        with tempfile.TemporaryDirectory() as out:
            review.copy_assets(out, [{"path": "/", "file": "index.html", "title": "Home"}])
            with open(os.path.join(out, "review", "index.html"), encoding="utf-8") as f:
                page = f.read()
        self.assertIn("/review/gate.js", page)
        self.assertIn(review._hash(), page)
        self.assertNotIn("__GATE__", page)


if __name__ == "__main__":
    unittest.main()
