"""Feature-module boundary for review/ (see CLAUDE.md, "Feature module isolation").

Host code may use only review.__all__, never review submodules, and must not carry any
review knowledge (Worker URL, browser scripts, panel wording). If one of these fails,
move the logic into review/ or promote it deliberately; don't widen the allowlist casually.
"""
import ast, os, re, unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SKIP_DIRS = {".git", ".cache", "site", "review", "node_modules", ".wrangler", "__pycache__"}
PUBLIC = None


def public_api():
    with open(os.path.join(ROOT, "review", "__init__.py")) as f:
        tree = ast.parse(f.read())
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(getattr(t, "id", "") == "__all__" for t in node.targets):
            return set(ast.literal_eval(node.value))
    raise AssertionError("review/__init__.py must define __all__")


def host_files(exts):
    for d, dirs, files in os.walk(ROOT):
        # Skip build output, the feature itself, and dot-dirs (tool scratch like .playwright-mcp/).
        dirs[:] = [x for x in dirs if x not in SKIP_DIRS and not x.startswith(".")]
        for f in files:
            if f.endswith(exts):
                yield os.path.join(d, f)


class Boundary(unittest.TestCase):
    def test_host_python_uses_only_public_api(self):
        api = public_api()
        for path in host_files((".py",)):
            rel = os.path.relpath(path, ROOT)
            with open(path) as f:
                tree = ast.parse(f.read())
            for node in ast.walk(tree):
                if isinstance(node, ast.Import):
                    for a in node.names:
                        self.assertFalse(a.name.startswith("review."), f"{rel}: imports {a.name}")
                if isinstance(node, ast.ImportFrom) and node.module:
                    self.assertFalse(node.module.startswith("review."), f"{rel}: imports from {node.module}")
                    if node.module == "review":
                        for a in node.names:
                            self.assertIn(a.name, api, f"{rel}: imports review.{a.name}")
                if isinstance(node, ast.Attribute) and getattr(node.value, "id", "") == "review":
                    self.assertIn(node.attr, api, f"{rel}: uses review.{node.attr} (not in __all__)")

    def test_host_code_carries_no_review_knowledge(self):
        banned = re.compile(r"workers\.dev|overlay\.js|gate\.js|KARMART_REVIEW|Feedback|vr-tab|KM_PASSPHRASE", re.I)
        for path in host_files((".py", ".js", ".yml", ".yaml")):
            rel = os.path.relpath(path, ROOT)
            with open(path, encoding="utf-8") as f:
                lines = f.read().splitlines()
            for n, line in enumerate(lines, 1):
                self.assertIsNone(banned.search(line), f"{rel}:{n}: {line.strip()}")


if __name__ == "__main__":
    unittest.main()
