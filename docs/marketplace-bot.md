# Marketplace bot

On [Marketplace in Admin](https://naijapages.com.ng/#/admin/marketplace), choose **Marketplace bot**. **Check now** runs one eligible batch. The source card shows the result, the last run time and the earliest next run. Refresh to see new results. **Pause** stops future checks on that source, including writes from a run in progress. **Hide** immediately removes an individual link from the public view and persists across checks. **Restore** returns it to normal eligibility. The global pause in Business Intelligence also stops marketplace checks.

The [marketplace](https://naijapages.com.ng/marketplace) and homepage show NaijaPages ads alongside recently checked offers from other sites. Visitors can search by product, seller, area or website. A state or condition filter leaves out listings where that detail is unknown. Unpriced offers sort last in both price orders and stay out of price ranges.

Member ads keep their own records, contact options and controls. External links open the original website. The last seen time indicates when the listing was online. It does not guarantee the seller's identity, inventory or price.

## Scheduling and verification

- On a branch Preview, set `MARKET_WATCH_ENABLED = "true"` and `MARKET_WATCH_DRY_RUN = "false"` together to check real offers independently of directory dry-run mode. The homepage and marketplace start one eligible background batch when loading the first page. The visible first page refreshes every 30 seconds. A time budget leaves unfinished links in the queue for the next run.
- The separate `naijapages-market-preview` Worker checks one due source every five minutes, even without visitors. It has no public URL or HTTP handler. It shares the Preview's leases, cooldowns and pause controls in `naijapages-db-dev` through `PREVIEW_DB`. There is no cron inside the Preview config.
- Preview public-page checks share a daily budget of 15,000 estimated D1 row writes. This leaves 85% of the account's 100,000 daily allowance for production and other activity. Each batch reserves room for a full run when claiming its source. The source's existing `last_result` tracks the UTC day and cumulative estimate. With schema 0010 the estimate counts six writes per new link, up to four per update and two for the source. Scheduler logs report actual D1 `rowsWritten` per completed batch. Recheck the estimate if indexes change. Approved feeds, other Workers and unrelated database activity can still use the account's remaining allowance.
- The scheduler's `PREVIEW_KV` points to the Preview's development rate-limit namespace. If a full batch would exceed the budget or D1 rejects a check for exceeding its daily allowance, both Workers defer automatic checks until midnight UTC (01:00 WAT). Existing listings remain available while D1 reads work. The `market:preview:d1-reset` entry expires automatically.
- Deploy scheduler updates separately from the repository root with `npx wrangler deploy --config wrangler.market-preview.toml`. When configuring approved feeds, set the same development-only `MARKET_FEEDS` secret on both Workers. Use the global pause in development to stop both immediately, or set `MARKET_WATCH_ENABLED` to `false` on both. Remove the scheduler trigger when retiring the Preview.
- Production checks one due marketplace source every five minutes on its own Cloudflare trigger. Each public source waits at least 20 minutes after a successful run. The three-minute lease prevents overlapping runs for one source. The business discovery and verification triggers keep their own budgets. Development is off by default. Set MARKET_WATCH_ENABLED to false to stop the scheduler and manual checks.
- A public run scans up to two catalogue pages and queues up to 60 new product links. Each source keeps up to 80 unchecked links in its existing cursor. The bot creates each indexed listing with its first check result. It also drains older queued rows, so this change needs no migration. Hiding a pending link saves that link immediately and keeps it hidden during concurrent checks.
- The bot checks saved links first and spaces public requests at least one second apart. Of 20 regular slots, 12 go to published offers, two to uncertain retries and six to new links when all queues have work. Unused slots go to the other queues. The separate Preview scheduler can check 10 additional new links, for up to 30 product pages per run.
- Jiji, Selloff, Jumia and PayPorte have category adapters. Kusnap checks its public homepage for supported product links. A configured adapter does not guarantee results. Pages that require an account, client-side rendering or a human check may need a provider feed. The bot identifies itself, checks robots.txt, declines redirects, applies backoff on source errors and respects Retry-After. It does not copy listings, seller contacts or photos.
- A link needs positive product evidence before it becomes visible. Checks become due again after 24 hours. Sold or unavailable products leave the public view. A missing page gets another check after at least six hours. Network errors do not count as missing. Offers without confirmation in 72 hours disappear until confirmed again.
- **Admin → Marketplace → Marketplace bot** shows visible offers, links awaiting checks (including uncertain retries), all tracked records and ended offers. The last-run note identifies whether a failure happened while reading site rules, scanning the catalogue, checking individual products or importing a feed. HTTP 403 and 429 responses stop further requests and postpone the source for at least six hours.
- Jiji checks start at least 2.5 seconds apart. After a failure the bot reads the site rules again, waits at least four seconds between requests and checks up to four, eight and then 16 products on consecutive successful runs. It works through the queue before requesting more links. Only explicitly cacheable rules are reused, for up to six hours. An access denial clears the cached rules and leaves the refused product in its queue. For persistent denials, [contact Jiji](https://jiji.ng/faq) about access for `NaijaPagesBot` or an approved feed.
- Selloff discovery checks its products, phones, electronics and tablets pages. The parser uses the current price on the primary product and requires a matching listing and an enabled purchase or seller action when structured stock data is absent. A JavaScript page without product cards cannot confirm a listing.
- Each provider keeps its own product IDs. Different sellers offering the same product stay separate. No business distance matching applies.

## Connecting approved catalogues

Use only feeds approved for displaying product facts and linking to the seller. Configure the **MARKET_FEEDS** encrypted Worker secret with a JSON object keyed by provider. Supported keys are jiji, selloff, jumia, konga, payporte, kusnap and shop_later. A valid feed takes precedence over public checks for that source. Leave a key out until it is ready. Never place tokens in Git, admin form fields or query strings.

Konga stays off without an approved feed or permission for public indexing. [Konga Affiliates](https://affiliate.konga.com/contact-us) can be contacted about catalogue access. If Konga grants permission to index product pages, the operator can set its MARKET_FEEDS entry to `{"publicIndex":true}` to use its public category adapter. Shop & Pay Later needs the confirmed provider host and a feed. An invalid configuration never falls back to crawling.

The following is an example schema, with a placeholder endpoint. The provider must supply an actual endpoint or a compatible export. This is not a claim that the platform provides this API.

```json
{
  "jumia": {
    "url": "https://partner.jumia.com.ng/example-feed",
    "token": "REPLACE_IN_CLOUDFLARE_ONLY"
  }
}
```

The token is optional and sent as a bearer header. The HTTPS endpoint must be on the provider domain or one of its subdomains. Shop & Pay Later also requires a confirmed host field containing its bare domain. Listing URLs must point to the provider domain or its www variant. The bot does not follow redirects. API errors omit credentials and response bodies.

The adapter expects JSON with up to 200 items and 1.5 MB per page. Use a stable product ID, a safe short title and a positive price in naira. Use the marketplace category names in src/data/marketplaceData.ts. Supported availability values are in_stock, out_of_stock, sold and removed.

```json
{
  "items": [
    {
      "id": "sample-42",
      "url": "https://www.jumia.com.ng/example-product.html",
      "title": "Sample speaker",
      "category": "Electronics & Appliances",
      "currency": "NGN",
      "price": 32000,
      "availability": "in_stock"
    }
  ],
  "complete": true
}
```

For multiple pages, send a non-empty next cursor on intermediate pages and complete=true only on the final page. Subsequent requests pass the cursor in the cursor query parameter. The bot checks another page after at least ten minutes and starts a new cycle six hours after completing one. Use a stable snapshot that can finish in less than 72 hours. A failed, empty or invalid response keeps the cursor in place. Two complete snapshots missing a previously active offer, at least six hours apart, retire it. Explicit unavailability takes effect in the current batch.
