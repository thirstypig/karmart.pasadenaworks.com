# karmart.pasadenaworks.com

Static staging copy of the **live** Shopify store (karmart.shop) for team copy review, with a
slide-out Feedback panel (page comments + click-to-place pins).

## Staging mirrors the LIVE store

`build.py` scrapes the public storefront at karmart.shop. It does **not** see unpublished
themes, theme drafts, or unpublished products. A copy or theme change appears on staging only
after it is **published in Shopify** and the site is rebuilt. The Shopify MCP is not used by the
build (it only works inside a Claude session); the public storefront is the source of truth.

## Previewing an unpublished theme (optional)

Set `THEME_ID` in `build.py` (or env `STAGING_THEME_ID`) to a theme's ID to copy that
**unpublished** theme instead of the live one; the banner then names it. Empty (default) = live.
IDs: Shopify admin → Online Store → Themes (the number in a theme's Preview URL), or the Shopify MCP
`themes` query. Works anonymously: one `?preview_theme_id=` request sets a preview cookie, then every
page is fetched with it; the build checks each page's theme ID and stops rather than ship the wrong
theme. Only theme files and theme-editor text differ: products, prices and descriptions are shared
by all themes, so they are always the live ones. Commit the `THEME_ID` change so CI and local agree.

## Current status

Live and in use-ready (2026-12-01): passphrase gate, Feedback panel with instructions, pins,
reviewer names, addressed workflow, `/review/` list, daily re-sync, phone layout fixed.
Theme: **live** (owner's choice 2026-12-01; switch `THEME_ID` when a draft needs review).
Waiting on the owner: a real-iPhone check (pin + mark addressed); team invite not sent yet.
Offered, not chosen yet: new-comment email alerts, admin delete button on `/review/`.

## Traps (learned the hard way)

- **The theme hides `div:empty` on phones.** Any empty overlay container collapses to 0 px and
  breaks position math (pins). Overlay containers need `display:block!important`.
- **Shopify varies per fetch:** per-request ids, the analytics beacon, which tags share a line, and
  how many stripped tags appear. Strip them in `STRIP_VOLATILE` and collapse blank runs in `<head>`,
  or the daily job commits all 73 pages. Check: two `--refresh` builds must be identical, and a CI
  "Run workflow" must log "Live store unchanged".
- **`?preview_theme_id=` answers 302/500**; only the cookie it sets matters. The theme marker
  (`Shopify.theme = {...}`) is stripped from output, so verify on the raw fetch, as `get()` does.
- **Never re-run an old failed deploy**: it republishes that commit's `site/` over newer work.
- **Shell chains:** `cmd | tail` hides a failing test's exit code. Use `set -o pipefail` before
  any test-then-push chain.

## Rebuild

```sh
python3 build.py --refresh   # re-download every page from karmart.shop, write site/
python3 build.py             # rebuild from .cache/ (offline, fast)
```

Output: `site/` (73 pages + `manifest.json` listing path, file and title for each page).
Two builds of an unchanged store are byte-identical (per-request Shopify IDs and the analytics
beacon are stripped), so a diff in `site/` means the live store changed. Fetches retry on
Shopify's HTTP 429 throttling.
**Passphrase gate is on** for every page and `/review/` (the team has the word). Only its salted
SHA-256 is committed (`GATE_HASH` in `review/__init__.py`), because the repo is public. To change it:
`KM_PASSPHRASE=newword python3 -c 'import review; print(review._hash())'`, paste the result into
`GATE_HASH`, rebuild, push. It is a courtesy lock, not security: the HTML is public and a short word
can be cracked from its hash. Comments are also readable straight from the Worker.

Local test: `python3 -m http.server 8765 -d site` → http://localhost:8765 (the Worker allows that origin).

## Deploy

- **Site:** push to `main`. `.github/workflows/pages.yml` uploads `site/` to GitHub Pages.
- **Automatic re-sync:** the same workflow runs daily at 13:00 UTC, and on "Run workflow" in the
  Actions tab. Those runs do `build.py --refresh`, run the tests, commit `site/` if the live store
  changed, and deploy. A push deploys `site/` exactly as committed (no rebuild).
  Custom domain `karmart.pasadenaworks.com` (CNAME → thirstypig.github.io), HTTPS enforced.
  `site/` is committed, so always rebuild before pushing.
- **Worker:** `cd review/worker && npm test && npx wrangler deploy`.
  Admin key (marks comments addressed): Worker secret `ADMIN_KEY`, set with
  `npx wrangler secret put ADMIN_KEY`. Not stored in the repo; setting a new one replaces the old.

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
The banner hint ("Comment with the Feedback tab.") is added by `overlay.js`, so it goes too.

```
review/
  __init__.py      public API + Worker URL, thread keys, banner hint (only Python entry point)
  overlay.js       Feedback panel + pins + "How to give feedback" (browser); hides addressed comments
  all.html         template for /review/: all comments, open/addressed, admin controls
  gate.js          passphrase gate (browser), on pages and /review/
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
  (`GET`/`POST /comments`, `GET /comments/all`, admin: `GET /comments/admin`, `POST /comments/addressed`).
- **All feedback in one place:** https://karmart.pasadenaworks.com/review/ lists every comment,
  grouped by page, filterable by name, page or text. Each page link opens with the panel open
  (`?feedback`). A brand-new page's comments can take ~60 s to appear there (KV list caching).
- **Addressed workflow:** after a fix is published in Shopify, open `/review/`, press "Admin" at the
  bottom, enter the admin key (remembered in that browser), pick the date the fix went live, and press
  "Mark addressed". The comment disappears from its page's panel (and its pin), but stays on
  `/review/` with "Commented <date> · Fixed on Shopify <date>". "Reopen" undoes it. Pin numbers count
  addressed pins too, so they never shift.
- Every comment carries the reviewer's `name` (required, max 60 chars, not verified;
  remembered per browser).
- Storage: Cloudflare KV namespace `karmart-review-COMMENTS` (id `4d25252912594ecbb9245128bf687c0e`),
  dedicated to this project (separate from VIPOK).
- One KV key per page: `<page>:en:home`, e.g. `home:en:home`, `p-5610878179:en:home` (product id),
  `c-all-p2:en:home`. The value is a JSON array of `{id, name, text, createdAt, xPercent?, yPercent?, addressedAt?}` (`addressedAt` = "YYYY-MM-DD").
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

## Status file

STATUS.md is read by Jimmy's claude.ai assistant as the source of truth. Whenever a change affects
scope, stack, hosting, URLs, shipped features, open bugs, or next phases, update the relevant
STATUS.md section and the Last updated date in the SAME commit as the change. Never leave STATUS.md
stale after a push.
