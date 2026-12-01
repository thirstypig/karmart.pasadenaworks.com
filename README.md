# karmart.pasadenaworks.com — KARMART staging copy for copy review

Static copy of the live store (karmart.shop) with the VIPOK-style feedback panel (yellow "Feedback" tab, page comments and click-to-place pins).

- `build.py` — fetches every live page and writes `site/` (73 pages: home, 15 collection pages
  incl. pagination, 54 products, contact, privacy). Run `python3 build.py --refresh` to re-sync
  with the live store after copy changes land in Shopify.
- `review/` — gate.js + overlay.js, adapted from the VIPOK preview. Comments go to the shared
  review Worker (`vipok-review.jimmyc316.workers.dev`) under thread keys prefixed `km-`, so they
  never mix with VIPOK threads.
- `site/` — what GitHub Pages serves (CNAME = karmart.pasadenaworks.com, noindex, robots Disallow).

No passphrase gate by default (search engines are still blocked). To add one, set `KM_PASSPHRASE`
before building; it is a courtesy lock, not security, since the hash ships in the page.

Cart, checkout, account and contact forms are disabled in staging. Theme CSS/JS and images load
from karmart.shop / cdn.shopify.com, so staging looks exactly like the live theme.

Deploy: GitHub Pages from the `site/` folder via the included workflow, or from branch `main` /docs.
