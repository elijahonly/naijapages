# Marketplace bot

On [Marketplace in Admin](https://naijapages.com.ng/#/admin/marketplace), choose **Marketplace bot**. **Check now** runs one eligible batch. The source card shows the result, the last run time and the earliest next run. Refresh to see new results. **Pause** stops future checks on that source, including writes from a run in progress. **Hide** immediately removes an individual link from the public view and persists across checks. **Restore** returns it to normal eligibility. The global pause in Business Intelligence also stops marketplace checks.

The [marketplace](https://naijapages.com.ng/marketplace) and homepage show NaijaPages ads alongside recently checked offers from other sites. Visitors can search by product, seller, area or website. A state or condition filter leaves out listings where that detail is unknown. Unpriced offers sort last in both price orders and stay out of price ranges.

Member ads keep their own records, contact options and controls. External links open the original website. The last seen time indicates when the listing was online. It does not guarantee the seller's identity, inventory or price.

## Scheduling and verification

- The production Worker uses the existing ten-minute monitoring trigger. One due source runs per tick, with a three-minute lease. Successful public link checks are spaced at least 20 minutes apart per source. The checks use D1 migration 0010. Development is off by default. Set MARKET_WATCH_ENABLED to false to stop the scheduler and manual checks.
- The public index checks Jiji category pages in rotation and Selloff’s homepage for links. Only supported product URLs on each source domain qualify. The bot checks robots.txt, declines redirects and access challenges, limits response sizes and uses backoff. No account, contact harvesting, content mirroring or AI key is required. A site can return no usable links, restrict requests or require a partner feed.
- Each discovery page adds up to 30 new links to a durable queue. Up to four links are checked per run. Public links require positive listing evidence. Checks become due again after 24 hours. Sold or unavailable inventory leaves the public view. A missing page gets another check after at least six hours. Timeouts and rate limits do not count as missing. Offers without a positive check in 72 hours disappear until confirmed again.
- Each provider keeps its own product IDs. Different sellers offering the same product stay separate. No business distance matching applies.

## Connecting approved catalogues

Use only feeds approved for displaying product facts and linking to the seller. Configure the **MARKET_FEEDS** encrypted Worker secret with a JSON object keyed by provider. Supported keys are jiji, selloff, jumia, konga, payporte, kusnap and shop_later. Adding a feed for Jiji or Selloff replaces public checks for that source. Leave a key out until it is ready. Never place tokens in Git, admin form fields or query strings.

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
