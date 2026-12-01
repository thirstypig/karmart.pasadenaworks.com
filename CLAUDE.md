# karmart.pasadenaworks.com

Static staging copy of the **live** Shopify store (karmart.shop) for team copy review, with a
slide-out Feedback panel (page comments + click-to-place pins).

## Staging mirrors the LIVE store

`build.py` scrapes the public storefront at karmart.shop. It does **not** see unpublished
themes, theme drafts, or unpublished products. A copy or theme change appears on staging only
after it is **published in Shopify** and the site is rebuilt. The Shopify MCP is not used by the
build (it only works inside a Claude session); the public storefront is the source of truth.

## Rebuild

```sh
python3 build.py --refresh   # re-download every page from karmart.shop, write site/
python3 build.py             # rebuild from .cache/ (offline, fast)
```

Output: `site/` (73 pages + `manifest.json` listing path, file and title for each page).
Two builds of an unchanged store are byte-identical (per-request Shopify IDs and the analytics
beacon are stripped), so a diff in `site/` means the live store changed. Fetches retry on
Shopify's HTTP 429 throttling.
Optional courtesy gate: `KM_PASSPHRASE=... python3 build.py` (hash ships in the page; not security).

Local test: `python3 -m http.server 8765 -d site` → http://localhost:8765 (the Worker allows that origin).

## Deploy

- **Site:** push to `main`. `.github/workflows/pages.yml` uploads `site/` to GitHub Pages.
- **Automatic re-sync:** the same workflow runs daily at 13:00 UTC, and on "Run workflow" in the
  Actions tab. Those runs do `build.py --refresh`, run the tests, commit `site/` if the live store
  changed, and deploy. A push deploys `site/` exactly as committed (no rebuild).
  Custom domain `karmart.pasadenaworks.com` (CNAME → thirstypig.github.io), HTTPS enforced.
  `site/` is committed, so always rebuild before pushing.
- **Worker:** `cd review/worker && npm test && npx wrangler deploy`.

## Feature module isolation

Follows the pattern in bahtzang-trader `docs/solutions/integration-issues/feature-module-isolation-pattern.md`
and tabledrop ADR-001: a feature lives in one folder, host code touches it through a small public
API, and the boundary is enforced by a test rather than by convention.

The review/comments feature is `review/`. Host code (`build.py`) may use only `review.__all__`:
`head_tags(path, product_ids)` and `copy_assets(out_dir, pages, product_ids)`. It may not
import review submodules or mention the Worker URL, the browser scripts, or panel wording.
`review/tests/test_boundary.py` enforces this and runs in CI before every deploy. If it fails,
move the logic into `review/`; don't widen the allowlist casually.

Deleting the feature = delete `review/`, the `import review` line, and the two calls.
The banner hint ("Use the yellow Feedback tab…") is added by `overlay.js`, so it goes too.

```
review/
  __init__.py      public API + Worker URL, thread keys, banner hint (only Python entry point)
  overlay.js       Feedback panel + pins (browser); asks for the reviewer's name once
  all.html         template for /review/, the all-comments page
  gate.js          optional passphrase gate (browser)
  tests/           boundary, thread keys, overlay-vs-build key match
  worker/          Cloudflare Worker "karmart-review" (src/, test/, wrangler.toml)
```

## Test

```sh
python3 -m unittest discover -s review/tests -t .
node --test review/tests/*.mjs review/worker/test/*.js
```

## Where comments are stored

- Worker: `karmart-review`, https://karmart-review.jimmyc316.workers.dev
  (`GET`/`POST /comments`, `GET /comments/all`).
- **All feedback in one place:** https://karmart.pasadenaworks.com/review/ lists every comment,
  grouped by page, filterable by name, page or text. Each page link opens with the panel open
  (`?feedback`). A brand-new page's comments can take ~60 s to appear there (KV list caching).
- Every comment carries the reviewer's `name` (required, max 60 chars, not verified;
  remembered per browser).
- Storage: Cloudflare KV namespace `karmart-review-COMMENTS` (id `4d25252912594ecbb9245128bf687c0e`),
  dedicated to this project (separate from VIPOK).
- One KV key per page: `<page>:en:home`, e.g. `home:en:home`, `p-5610878179:en:home` (product id),
  `c-all-p2:en:home`. The value is a JSON array of `{id, name, text, createdAt, xPercent?, yPercent?}`.
  `site/review/threads.json` maps each key to its page.
- CORS allows only `https://karmart.pasadenaworks.com` and `http://localhost:8765`.
- There is no delete API. To remove comments (from `review/worker/`):
  ```sh
  npx wrangler kv key list   --binding COMMENTS --remote
  npx wrangler kv key get    "<thread>" --binding COMMENTS --remote
  npx wrangler kv key delete "<thread>" --binding COMMENTS --remote   # deletes the whole page thread
  ```
  To remove a single comment, `get` the array, edit it, and `put` it back. Reads may serve the old
  value for up to ~60 s after a change (KV edge caching).
