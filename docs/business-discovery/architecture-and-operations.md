# NaijaPages Nationwide Business Discovery, Verification & Monitoring Architecture

This document is the operational and architectural guide for the NaijaPages **Business Intelligence** discovery, verification, deduplication, and continuous monitoring system built natively on Cloudflare Workers, D1, Queues, Cron Triggers, KV, and R2.

## Production setup

The explicit `production` environment runs both schedules. Development and the unflagged fallback stay disabled and in dry run. The production deployment can begin checking existing listings immediately. Pause monitoring in **Admin → Business Intelligence → Bot Controls** before rollout if you need to review the limits first.

1. Confirm the Cloudflare D1 database and primary and dead-letter queues below exist. Use `npm run cf:deploy:prod` for a release. It builds the site, applies migrations through 0008 and deploys with `--env production`. A GitHub merge alone does not confirm a production release.
2. Production sets `OSM_OVERPASS_URL` in `wrangler.toml` to the [VK Maps Overpass interpreter](https://wiki.openstreetmap.org/wiki/Overpass_API#Instances_with_global_data_coverage). Keep the URL free of credentials. The hourly job sends one bounded query with a project user agent, map coordinates, tag filters and an optional page marker. Check **Sources & Jobs** with a small manual job and leave the endpoint field empty to test the deployed setting. Use a dedicated service or a regional extract before increasing throughput.
3. Review the [OpenStreetMap licence and attribution terms](https://www.openstreetmap.org/copyright), including any share-alike obligations. Approve and enable OpenStreetMap under **Sources & Jobs** when permitted. Until both the endpoint and the approval are present the discovery bot makes no national queries. Registry feeds and individual website imports remain separate manual connectors.
4. Check **Overview & Coverage** for the current pass, area, last result, verification counts and Gemini usage. Inspect **Review Queue** before publishing. Automatic publishing stays off by default. A single map result cannot meet the default two-source threshold. Existing listing alerts can move to review or be dismissed without changing the listing.
5. Pause each bot separately or use the global switch in **Bot Controls**. Before a rollback, pause both bots and retain D1 jobs and monitoring records. Reverting the Worker can leave the additive 0007 indexes and usage table in place.

Google Maps listings are excluded. [Google Maps Platform terms, section 3.2.3](https://cloud.google.com/maps-platform/terms) restrict bulk extraction and directory use. A Gemini key does not change those terms.

### Recovering from D1 limits

Discovery, verification, sign-in and live directory requests share the account's D1 allowance. Check `/api/health/bindings` before retrying jobs. When D1 reports a daily row limit, the endpoint returns HTTP 503 and gives the next UTC reset in `bindings.d1.retryAt` and the `Retry-After` header. [Cloudflare documents the daily reset at midnight UTC](https://developers.cloudflare.com/d1/platform/pricing/), which is 01:00 WAT. Check the deployment log after a quota outage. If a migration failed, rerun the production deployment after the reset.

Migration 0008 adds indexes for candidate comparisons and public directory changes. It keeps the stored records and checkpoints intact. Duplicate checks reuse the approved member shortlist for each state in a batch. Candidate phones and domains share a lookup for up to 25 candidates. The dashboard groups coverage in a single pass per directory. The seed import records completion per catalogue version in the existing seed history.

After database access resumes, the scheduler recovers interrupted runs and resends scheduled jobs that spent at least one hour queued after dispatch. An atomic claim protects against late delivery of the original message. Check **Sources & Jobs** for a completed hourly job, then compare the position in **Overview & Coverage** with the previous checkpoint. A successful snapshot import can coexist with an upstream error in the job details.

### Optional Gemini review assistance

Use a restricted Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey). Add a Cloudflare Worker **secret** named `GEMINI_API_KEY`. Keep the key out of Git, Vite variables, forms and messages. The CLI alternative below prompts privately and deploys a new Worker version.

```bash
npx wrangler secret put GEMINI_API_KEY --env production
```

In **Bot Controls** turn on **Ask Gemini to flag ambiguous website notices** and choose a daily call limit. Start small and check provider pricing and data terms. The model defaults to `gemini-3.1-flash-lite`. Change `GEMINI_MODEL` in production variables to select a compatible structured-output model.

Only short excerpts of public site text around possible closure or relocation notices go to Gemini. The Worker strips markup and masks common email, phone and URL formats. Review data-sharing requirements before enabling this option. A response can only add a human review suggestion with a matching quote. It cannot edit, publish, verify or close a listing. A missing key, disabled switch or zero budget prevents calls. D1 reserves each attempt before sending, including failed calls, and the budget resets at midnight UTC (01:00 WAT). Provider errors leave ordinary checks available.

## 1. Scheduling and recovery

| Task | Production schedule | Progress |
|---|---|---|
| National discovery | Every hour on the hour | One page of up to 50 raw map features, subject to smaller admin limits |
| Existing listings | Every ten minutes starting at five past each hour | Up to five due checks per tick with individual next-check dates |
| Verified catalogue import | Daily at 02:00 WAT | Existing seed history |

In **Bot Controls**, **Max Batch Size per Job** can lower the national limit. A value above 50 still requests 50 features. Both live and fallback pages use this limit. A short page, invalid records, repeat imports and businesses held for review can all lower the published count.

The first national pass prioritises capital areas across all 36 states and the FCT. It continues over a 393-area grid of half-degree boxes intersecting the state extents. Each named feature is screened against the bundled Natural Earth boundaries using its own point or centre. Small island gaps and borders are approximate. The bot does not assign an entire tile to one LGA. Unmapped businesses and entries without supported tags or a name can be missed. A complete pass starts again to pick up changes.

D1 stores the current `scan` and completed `nextScan` in the latest `discovery_jobs.search_parameters_json` with key prefix `ng-grid-v1:`. Retain that job during any history cleanup. A full page resumes in the same area after the last raw element type and ID, including rejected rows. A short page moves to the next area. The status and next position commit in one update after ingestion. Failed pages retry from the original position, and repeated imports match by source and record ID. Incomplete responses, previews and unrelated manual jobs cannot advance the scan. Investigate repeated failures in **Sources & Jobs** before changing source or batch settings.

With `OSM_SNAPSHOT_FALLBACK=true`, a national job can read the current area's [dated Nigeria extract](../../worker/osm/README.md) after an upstream timeout, server failure, rate limit or incomplete response. The job note shows the snapshot date and reason. Both paths use the same OpenStreetMap IDs and attribution. Snapshot rows never update an existing record or give it another corroborating source. An unavailable tile leaves the position unchanged and follows the normal retry policy. Each new hour tries the live service first. Manual tests always call the configured service directly unless a cached response is available.

The verification schedule enrols approved seed and member listings and published discoveries in bounded batches. It checks the public status again at execution time. An untouched installation allows 650 checks per UTC day, with earlier admin choices preserved. Rechecks share that budget, so the time to cover the whole catalogue depends on the backlog. A matching public name or phone is evidence of a web presence, not proof that a shop is trading. Missing websites, third-party links and unrelated pages need manual confirmation. Outages and HTTP 410 responses alone cannot archive a business. Independent corroboration or an explicit admin decision is required.

---

## 2. Supported Discovery Sources & Licensing Policy

Every source in `discovery_sources` starts with `permission_status = 'pending_review'` and `enabled = 0`. A database `CHECK` constraint prevents enabling any source that is not explicitly `approved`.

| Source ID | Connector | Licence & Attribution | Compliance Notes |
|---|---|---|---|
| `openstreetmap_overpass` | OpenStreetMap Overpass API | **ODbL-1.0** — `© OpenStreetMap contributors` (`https://www.openstreetmap.org/copyright`) | Read-only boxes up to 0.5° × 0.5°. The OSM editing API is excluded. Legal review is recommended before redistributing mixed ODbL databases (share-alike rules). |
| `official_website_structured` | Public HTTPS JSON-LD (`schema.org/LocalBusiness`) | Business Public Website (`Public Website Structured Metadata`) | SSRF-guarded (`validateSafeExternalFetchUrl`); extracts only explicitly published structured metadata; never bypasses logins/paywalls/CAPTCHAs. |
| `authorised_open_registry` | Partner / Chamber / Open JSON Feeds | Open Government / Partner Licence | Ingests only explicitly authorised JSON endpoints with attribution preserved per record. |

**Strictly prohibited**: Scraping restricted platforms (Google Maps, social media), bypassing authentication/CAPTCHAs, or fabricating missing fields.

---

## 3. Database Schema, Migrations & Rollback

- **Migration 0004** (`worker/migrations/0004_business_discovery.sql`): `discovery_sources`, `discovery_jobs`, `discovered_businesses`, `business_evidence`.
- **Migration 0005** (`worker/migrations/0005_discovery_intelligence_monitoring.sql`): extends `discovery_sources`, `discovered_businesses`, `discovery_jobs`, and `businesses` with provenance/health/lifecycle columns and adds:
  - `business_monitoring`
  - `business_change_history`
  - `bot_review_queue`
  - `discovery_coverage_cells`
  - `discovery_bot_settings`
- Migration 0006 adds dispatch recovery, pause controls, monitoring locks and identity links.
- Migration 0007 adds scan and monitoring indexes and a daily Gemini usage table. It updates the monitoring budget only for untouched default settings.
- **Rollback SQL for the earlier pilot** Stored safely outside `worker/migrations/` at `docs/business-discovery/migrations-rollback.sql` so Wrangler never runs it automatically.

Apply migrations:

```bash
# Local development D1
npm run cf:db:migrate:local

# Remote development D1
npm run cf:db:migrate:dev

# Production D1 (run only during an approved release window)
npm run cf:db:migrate:prod
```

---

## 4. Cloudflare Queues, Cron Triggers & Environment Configuration

Configured in `wrangler.toml`:

- **Development queues**: `naijapages-discovery-dev` + DLQ `naijapages-discovery-dev-dlq`
- **Production queues**: `naijapages-discovery` + DLQ `naijapages-discovery-dlq`
- Production schedules use `0 * * * *` for discovery and `5,15,25,35,45,55 * * * *` for verification.

Create Cloudflare Queue resources before first production enablement (not run automatically):

```bash
npx wrangler queues create naijapages-discovery-dev
npx wrangler queues create naijapages-discovery-dev-dlq
npx wrangler queues create naijapages-discovery
npx wrangler queues create naijapages-discovery-dlq
```

### Explicit production environment

| Variable | Production | Purpose |
|---|---|---|
| `DISCOVERY_ENABLED` | `"true"` | Master kill-switch for queue execution and scheduling |
| `DISCOVERY_SCHEDULER_ENABLED` | `"true"` | Enables Cron-triggered job creation (requires `DISCOVERY_ENABLED="true"`) |
| `DISCOVERY_DRY_RUN` | `"false"` | Validates job parameters without external HTTP requests |
| `DISCOVERY_MAX_JOBS_PER_RUN` | `"5"` | Max jobs created per cron invocation |
| `DISCOVERY_MAX_ATTEMPTS` | `"3"` | Max retries before routing to Dead-Letter Queue |
| `DISCOVERY_STALE_JOB_TIMEOUT_MS` | `"900000"` | Threshold (15 min) to recover stuck `running` jobs |
| `DISCOVERY_MAX_QUEUED_BACKLOG` | `"100"` | Backlog ceiling to prevent runaway queues |

All secrets (e.g., `BETTER_AUTH_SECRET`, optional provider keys) are configured via `wrangler secret put` and never committed to source control.

---

## 5. Verification, Confidence Scoring & Publishing Rules

1. **Zero Fabrication**: Missing phones, websites, ratings, reviews, hours, or CAC numbers remain `NULL`/`0`.
2. **Honest Verification Tiers**:
   - `discovered` — raw single-source record
   - `evidence_checked` — contact/address checked across evidence
   - `listing_verified` — corroborated across ≥ 2 independent sources with zero conflicts
   - `registry_corroborated` — corroborated with an authorised open registry/partner feed
   - `owner_verified` — **ONLY** granted via member ownership claim + admin verification (`isVerified = true`)
3. **Automatic approval** uses both minimums in **Bot Controls**. Enter a percentage from 40 to 100. The API stores a fraction, so 40% is `0.40`. A score of 40% passes a 40% threshold and 39.9% stays in review. Set the source minimum to 1 to allow a single approved source. A fresh installation starts with automatic approval off, 85% confidence and two sources.
4. Each listing still needs an enabled, approved source, a name, category, Nigerian state, and a location or contact. Conflicts, suspected duplicates, closure signals and active manual reviews prevent automatic approval. Publication never grants an Owner Verified badge.
5. **Branch-aware deduplication** keeps separate locations distinct. Records sharing a brand name or domain at distinct physical locations (> 350 m apart, different state/LGA, or distinct street addresses) are classified as `distinct_branch` and never merged.

---

### Resolving pending matches

After each live national scan, the bot checks up to 50 pending duplicate cases. In the Review Queue, **Resolve clear matches** checks all eligible pending cases in batches of 20. The manual check only merges duplicates unless the admin also selects branch publication. Both paths respect the same source, confidence, publishing and pause controls. A high confidence score alone cannot establish that two records represent the same outlet.

- A case needs one eligible published match, the same full name and business type, and no active review or conflicting evidence.
- Separate locations over 350 m apart, different states without comparable coordinates, or two matching OpenStreetMap bank or shop points at least 200 m apart can qualify as separate branches. A shared address with conflicting coordinates needs review. Approved branches have their own listing and monitoring schedule.
- The bot automatically merges matching listings up to and including **100 metres** apart. It measures straight-line distance between two valid pins before rounding. A member’s explicit Google Maps pin can qualify. A missing pin, ambiguous target, private residence, or conflicting branch, unit, address, contact or locality keeps the case out of automatic merging.
- Merges preserve both original records and their evidence. The duplicate ID resolves to the single surviving public listing. Ownership and verified badges stay with the original listing. The review task and change history record the decision and target.
- Ambiguous cases stay pending. To merge manually, compare each possible match and choose **Merge duplicate** for exactly one live listing.

## 6. Continuous Monitoring & Anti-False-Closure Policy

1. **First unreachable check**: Transitions to `watch`, keeps the business **published**, and schedules a recheck in 3 days.
2. **Repeated failures**: Transitions to `potentially_outdated` -> `under_investigation` and creates a `bot_review_queue` task.
3. **Relocation detected**: Transitions to `relocated` with suggested action `update_location` — never archived as closed.
4. A discovered listing can be archived on an independent confirmation at the configured threshold or by an explicit admin decision. Separate wording on the same site is never independent corroboration. Handle changes to seed and member listings in business moderation.

---

## 7. Admin Operations Guide (`#/admin/intelligence`)

All endpoints under `/api/v1/admin/discovery/*` require an authenticated Cloudflare D1 `admin` session (`requireAdmin` middleware) and record every decision in both `audit_log` and `business_change_history`.

- **Overview & Coverage**: Monitor total authentic listings, 37-state coverage gaps, and least-covered categories.
- Open the [Review Queue](https://naijapages.com.ng/#/admin/intelligence/review) and select **Possible duplicates**. The new listing appears on the left and the existing match on the right. Amber rows show differences. A missing value means the comparison is incomplete. Use the map and source links for context.
- **Same place** merges into the selected live listing. **Another branch** publishes a separate location and marks it distinct from all open matches. **Different business** publishes a new independent listing. **Unsure? Move to review** leaves the case for investigation under **In review**. Open **Sources and review history** for supporting details.
- **Sources & Jobs**: Approve/enable/disable sources, reset tripped circuit breakers (auto-trips after 3 consecutive failures for 30 minutes), enqueue bounded manual discovery jobs, and retry failed jobs.
- **Monitoring & History**: Review health anomalies, archive confirmed closures, restore archived listings, and audit the immutable change history.
- **Bot Controls**: Toggle Global Pause, Discovery Pause, Monitoring Pause, daily job limits, confidence thresholds, and optional AI budget caps.

---

## 8. Troubleshooting, Emergency Disablement & Cost Control

### Immediately Disable the Bot
1. **Instant UI Switch**: Open `#/admin/intelligence` -> click **Pause All Bot Jobs** (sets `discovery_bot_settings.global_paused = 1` in D1 immediately).
2. **Infrastructure Kill-Switch**: Set `DISCOVERY_ENABLED = "false"` and `DISCOVERY_SCHEDULER_ENABLED = "false"` in `wrangler.toml` and redeploy.

### Recovering Failed or Dead-Lettered Jobs
- Open `#/admin/intelligence` -> **Sources & Jobs** -> locate the `failed` job -> click **Retry** (resets attempt counter and re-enqueues safely).
- If a source's circuit breaker tripped (`circuit_open`), wait for the 30-minute cooldown or click **Reset Circuit** after verifying upstream availability.

### Adding a New Legal Source
1. Implement `DiscoverySourceAdapter` in `worker/src/services/discovery/sources/`.
2. Register the adapter in `worker/src/services/discovery/sources/registry.ts` with `permission_status = 'pending_review'` and `enabled = 0`.
3. Add deterministic fixture unit tests (no live network calls in CI).
4. Review legal licence/attribution terms, then approve and enable the source in `#/admin/intelligence`.

### Operating costs

Track Worker, D1, queue, provider and Gemini usage before increasing limits. The monitoring cap counts new jobs and the Gemini cap counts call attempts. Neither is a currency limit. Review accumulated alerts and D1 usage after the first day.
