"""Thread keys and head tags. Keys must pass the Worker's THREAD_RE, read from
worker/src/lib.js so the two can't drift apart."""
import json, os, re, sys, unittest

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

    def test_built_manifest_keys_are_valid_and_unique(self):
        path = os.path.join(ROOT, "site", "manifest.json")
        if not os.path.exists(path):
            self.skipTest("site/ not built")
        keys = [m["thread"] for m in json.load(open(path))]
        self.assertEqual(len(keys), len(set(keys)), "duplicate thread keys")
        self.assertEqual([k for k in keys if not valid(k)], [])


class HeadTags(unittest.TestCase):
    def test_config_and_scripts(self):
        html = review.head_tags("/")
        cfg = json.loads(re.search(r"window\.KARMART_REVIEW=(\{.*?\});", html).group(1))
        self.assertEqual(cfg["api"], review.API)
        self.assertEqual(cfg["page"], "home")
        self.assertEqual(cfg["note"]["target"], "#km-staging-bar")
        self.assertIn("/review/overlay.js", html)
        if not review.PASSPHRASE:
            self.assertNotIn("gate.js", html)
            self.assertNotIn("hash", cfg)


if __name__ == "__main__":
    unittest.main()
