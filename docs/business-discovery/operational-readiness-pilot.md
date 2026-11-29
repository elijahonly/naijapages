# Business Discovery — Safe Operational Readiness & Pilot Runbook

This runbook takes the discovery system from code present to a controlled pilot. It deliberately does not switch on nationwide scheduled discovery automatically.

## Current safe defaults

The production and top-level wrangler.toml settings keep discovery disabled, scheduling disabled, and dry-run enabled. The Overpass endpoint is unset. Source records are created as pending_review and disabled. These are intentional safety gates.

## 0. CI and release gates

The GitHub Actions workflow runs on pushes to main and ops/**, pull requests to main, and manual dispatch. It performs:

1. npm ci
2. npm run lint
3. npm run cf:test
4. npm run build
5. npx wrangler deploy --env production --dry-run

A green workflow is a code/configuration check only. It does not prove Cloudflare resources, secrets, migrations, live source permission, or production runtime are ready.

## 1. Confirm Cloudflare prerequisites (operator action)

Using the Cloudflare account with access to the NaijaPages Worker:

- Confirm Worker naijapages, production D1 naijapages-db-prod, R2 naijapages-media-prod, KV binding, and queues exist.
- Confirm both queues exist: naijapages-discovery and naijapages-discovery-dlq.
- Confirm queue consumer and DLQ settings match wrangler.toml.
- Confirm production secrets are present (do not print or commit them).
- Back up D1 before applying any pending production migrations.
- Apply migrations during an approved release window: npm run cf:db:migrate:prod.
- Check migration status and the admin dashboard after the migration.

## 2. Choose and approve a source

Do not enable any connector until its terms, access limits, attribution, and intended reuse have been reviewed.

For an OpenStreetMap pilot:
- Review ODbL obligations and attribution: https://www.openstreetmap.org/copyright
- Use a permitted Overpass endpoint and observe its published usage policy. Do not treat a public endpoint as a production SLA.
- Keep a small pilot geographic bounding box; do not start nationwide scans.
- In the Admin Business Intelligence workspace, approve the source only after review, then enable it with conservative rate limits.
- Confirm records carry required OSM attribution and source links.

The official-website structured-data and authorised-registry connectors also require source-by-source permission/usage review. Restricted-platform scraping, login/CAPTCHA bypass, or inventing missing business fields is prohibited.

## 3. Pilot settings (not nationwide rollout)

Before a limited live pilot, verify production environment configuration and set the endpoint only after choosing an approved service:

- OSM_OVERPASS_URL: approved endpoint URL ending in /api/interpreter
- OSM_USER_AGENT: identify NaijaPages and provide a contact route
- Keep DISCOVERY_DRY_RUN=true while testing configuration and job creation.
- Keep DISCOVERY_SCHEDULER_ENABLED=false; use a manually created bounded job for the first pilot.
- Use small caps (max 1 job/run, a low daily limit, backlog ceiling, and source rate limit) and one small bounding box.
- Review candidate evidence, deduplication, attribution, and logs before considering any publish path.

A live pilot must be separately approved. Never change these controls to true just to make a CI test pass.

## 4. Monitoring and emergency stop

Monitor the admin #/admin/intelligence workspace and Cloudflare Worker/Queue/D1 logs for:
- queued, running, completed, partial, failed, and dead-letter jobs
- backlog and daily budget usage
- source rate limiting and circuit breakers
- duplicate/conflict/review-queue volume
- candidate source attribution and location quality

Emergency response:
1. Use the admin Pause All Bot Jobs control.
2. Set DISCOVERY_ENABLED=false and DISCOVERY_SCHEDULER_ENABLED=false in production Worker configuration and redeploy if the pause must be infrastructure-enforced.
3. Check queue backlog and DLQ; do not bulk-retry until failure causes are understood.
4. Preserve job records, evidence, and audit history.

## 5. Nationwide activation checklist

Do not enable the 02:00 WAT cron until all boxes are independently confirmed:

- [ ] Production D1 migrations complete and verified
- [ ] Production queues and DLQ exist and have correct bindings
- [ ] Worker secrets and health checks verified
- [ ] At least one source reviewed, approved, enabled, and tested within its policy
- [ ] Small live pilot passed; evidence, attribution, deduplication, and review gates checked
- [ ] Coverage boundaries validated and rollout is staged by state/LGA
- [ ] Daily job, per-run, backlog, and rate limits approved
- [ ] Admin pause and recovery procedures tested
- [ ] CI green on the release commit
- [ ] Explicit release approval recorded

Only then should the production discovery master switch and scheduler be enabled, and only with a staged cap. Increase coverage gradually while observing queue, source health, review workload, and cost. The cron is 0 1 * * * UTC (02:00 Africa/Lagos).
