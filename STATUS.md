# STATUS — karmart.pasadenaworks.com

**Last updated:** 2026-12-01

## One-line description
Passphrase-protected staging copy of the KARMART Shopify store (karmart.shop) where the team leaves
comments and pins on pages to request copy and design changes.

## Scope / positioning
For the KARMART team (internal reviewers) and the owner, who makes the fixes in Shopify. It is a
review tool, NOT a store: cart, checkout, accounts and forms are disabled, search engines are
blocked, and it is not a development theme. It shows the live theme by default; it can show one
unpublished theme instead.

## Stack & hosting
- Static HTML scraped from the public storefront by `build.py` (Python, no dependencies).
- Theme CSS, JS and images load from karmart.shop / cdn.shopify.com.
- Review feature: `review/`, an isolated module (browser JS overlay, `/review/` page, passphrase gate).
- Comments: Cloudflare Worker `karmart-review` + KV namespace `karmart-review-COMMENTS`.
- Hosting: GitHub Pages via GitHub Actions. It deploys on push, re-syncs daily at 13:00 UTC, and
  re-syncs on "Run workflow". HTTPS is enforced.

## URLs
- Staging: https://karmart.pasadenaworks.com (passphrase shared with the team)
- All feedback: https://karmart.pasadenaworks.com/review/
- Comment API: https://karmart-review.jimmyc316.workers.dev
- Live store: https://karmart.shop
- Repo: github.com/thirstypig/karmart.pasadenaworks.com

## Shipped (last 60 days)
- 2026-11-30: Own Worker and KV (moved off VIPOK's); feature-module boundary enforced by tests in CI.
- 2026-12-01:
  - Reviewer names; the `/review/` all-feedback page; page-title panel header.
  - Daily re-sync; deterministic builds, so re-syncs only commit when the store actually changed.
  - Passphrase gate on all pages and `/review/`.
  - "How to give feedback" instructions in the panel.
  - Addressed workflow: the admin marks a comment addressed with its fix date; it leaves the page
    and stays on `/review/` with both dates.
  - Phone fixes (pin placement, iOS zoom, banner height, tab size).
  - Optional unpublished-theme preview (off).
  - Actions versions bumped.

## In progress
Nothing.

## Open bugs / known issues
- The passphrase gate is a courtesy lock, not security. Comments can be read straight from the API.
- A brand-new page's comments can take about 60 s to appear on `/review/` (KV list caching).
- Not yet tested on a real iPhone (tested at phone size in a desktop browser).
- One GitHub Pages deploy failed on 2026-12-01 ("artifact not found"), most likely a one-off on
  GitHub's side. Later deploys passed.

## Next phases (in order)
1. Owner checks on a real phone, then sends the team the invite (link + passphrase).
2. Optional: new-comment email alerts to the owner.
3. Optional: admin "Delete" button on `/review/` (deleting needs wrangler today).
4. When a theme draft needs review: set `THEME_ID` in `build.py`.

## Decisions changed recently
- Access changed from "anyone with the link" to "passphrase gate" (2026-12-01, owner request).
- Staging stays on the live theme; draft preview is built but off (2026-12-01).
