# karmart.pasadenaworks.com — KARMART staging copy for copy review

Static copy of the live store (karmart.shop) with a feedback panel (yellow "Feedback" tab, page
comments and click-to-place pins) so the team can review copy and request changes.

- `build.py` — fetches every live page and writes `site/` (73 pages: home, 15 collection pages
  incl. pagination, 54 products, contact, privacy). Run `python3 build.py --refresh` to re-sync
  with the live store after changes are **published** in Shopify.
- `review/` — the self-contained review feature: browser scripts (`overlay.js`, optional
  `gate.js`), the Python entry point build.py calls, and the Cloudflare Worker (`review/worker/`,
  `karmart-review.jimmyc316.workers.dev`) that stores comments in its own KV namespace.
- `site/` — what GitHub Pages serves (CNAME = karmart.pasadenaworks.com, noindex, robots Disallow).

Pages and `/review/` sit behind a passphrase gate (a courtesy lock, not security; search engines are
also blocked). See `CLAUDE.md` to change the passphrase.

Cart, checkout, account and contact forms are disabled in staging. Theme CSS/JS and images load
from karmart.shop / cdn.shopify.com, so staging looks exactly like the live theme.

Deploy: push to `main`; `.github/workflows/pages.yml` publishes `site/` to GitHub Pages.
The workflow also re-syncs from the live store daily and on "Run workflow".
All comments in one list: https://karmart.pasadenaworks.com/review/. Once a fix is live on the store,
an admin marks the comment addressed there: it leaves the page's panel and stays on the list with the
date it was made and the date it was fixed.

See `CLAUDE.md` for rebuild, deploy and comment-storage details.
