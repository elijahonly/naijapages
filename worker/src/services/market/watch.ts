import { MARKET_PAGE_SIZE, MARKET_PREVIEW_SIZE, marketAreas, marketState, priceBounds } from '../../../../src/data/marketFilters';
import { ValidationError } from '../../lib/validation';
import type { AuthSessionUser, Bindings } from '../../types';
import { categoryPage, challenge, connection, discoverLinks, hour, origin, pageStatus, readSiteRules, request, secureUrl, SourceError, sources, type Candidate, type Fetch, type SiteRules } from './sources';
import { readFeed } from './feed';
import { previewBudget } from './previewQuota';

export const MARKET_CRON = '2,7,12,17,22,27,32,37,42,47,52,57 * * * *';
const DISCOVERY_LIMIT = 60;
const CHECK_LIMIT = 20;
const SCHEDULED_PREVIEW_LIMIT = 30;
const QUEUE_LIMIT = 80;
type QueueItem = { id:string; url:string; misses:number; status:string };
type Pending = Candidate & { created:number };
type FirstCheck = Pending & {
  price:number|null; status:'live'|'ended'|'queued'; due:number; misses:number;
};

function selectChecks(live:QueueItem[], queued:QueueItem[], retries:QueueItem[], limit:number) {
  // Reserve slots for rechecks and retrying uncertain links. Fill any unused
  // slots with new links first, then the oldest remaining rechecks.
  const current = Math.min(12,Math.floor(limit * 0.6));
  const retry = limit >= 10 ? 2 : 1;
  const checks = [
    ...live.slice(0,current), ...retries.slice(0,retry), ...queued,
    ...live.slice(current), ...retries.slice(retry),
  ].slice(0,Math.min(limit,CHECK_LIMIT));
  if (limit<=CHECK_LIMIT) return checks;
  // Only spend the additional scheduled capacity on first checks.
  const used = checks.filter(item => queued.includes(item)).length;
  return checks.concat(queued.slice(used, used + limit - CHECK_LIMIT));
}

type State = {id:string; paused:number; cursor:string; next_run:number; last_run:number|null; last_result:string|null; lease_until:number; failures:number};
const day=24*hour;
const notPaused="NOT EXISTS (SELECT 1 FROM discovery_bot_settings WHERE id='default' AND global_paused=1)";
const eligible="paused=0 AND "+notPaused;
const claimed='EXISTS (SELECT 1 FROM market_sources WHERE id=? AND lease=? AND '+eligible+')';
type MarketBindings = Pick<Bindings, 'DB' | 'APP_ENV' | 'MARKET_WATCH_ENABLED' | 'MARKET_WATCH_DRY_RUN' | 'DISCOVERY_DRY_RUN' | 'MARKET_FEEDS'>;
export const previewWatchEnabled = (env: MarketBindings) =>
  env.APP_ENV === 'preview' && env.MARKET_WATCH_ENABLED === 'true' && env.MARKET_WATCH_DRY_RUN === 'false';
const enabled = (env: MarketBindings) => env.APP_ENV === 'preview'
  ? previewWatchEnabled(env)
  : env.MARKET_WATCH_ENABLED === 'true' && env.DISCOVERY_DRY_RUN !== 'true';
const live="hidden=0 AND status IN ('live','missing') AND last_seen>=?";
const zero={found:0,checked:0,active:0,ended:0,uncertain:0};
type Summary=typeof zero & {note:string};

// Unchecked candidates share the existing, unindexed cursor write. They are
// promoted to indexed rows only after a check or an explicit moderation action.
function cursorOf(row:State,mode:string) {
  let offset = '', start = 0;
  let rules: SiteRules | undefined;
  let recovery = 0;
  const pending = new Map<string,Pending>();
  try {
    const state=JSON.parse(row.cursor);
    if (state.mode === mode) {
      offset = String(state.offset || '');
      start = Number(state.start) || 0;
      if (row.id==='jiji' && mode==='index') {
        rules=state.rules;
        if ([4,8,16].includes(state.recovery)) recovery=state.recovery;
      }
    }
    if (Array.isArray(state.pending)) {
      for (const item of state.pending.slice(0, QUEUE_LIMIT)) {
        if (typeof item?.id === 'string' && item.id.startsWith(row.id + ':') && typeof item.url === 'string') {
          pending.set(item.id, item);
        }
      }
    }
  } catch { /* First run. */ }
  return {offset,start,pending,rules,recovery};
}

export async function runMarketWatch(env:MarketBindings,manual?:string,fetcher:Fetch=fetch,now=Date.now(),scheduled=false) {
  const beganAt = Date.now();
  // HTTP Preview tasks have a 30s waitUntil window. Leave room for the last
  // fetch (6.5s), request spacing and the D1 batch that releases the lease.
  const hasTime = () => env.APP_ENV !== 'preview' || Date.now() - beganAt < (scheduled ? 90_000 : 17_000);
  const {DB:db}=env;
  if(!enabled(env)) {
    if(manual) throw new ValidationError('Marketplace checks are disabled.',409);
    return null;
  }
  const states=(await db.prepare('SELECT * FROM market_sources WHERE '+eligible+' AND lease_until<=? AND next_run<=? ORDER BY next_run,id')
    .bind(now,now).all<State>()).results;
  const row=states.find(s=>{
    if(manual && s.id!==manual) return false;
    const src=sources.find(x=>x.id===s.id);
    return src && ['index','feed'].includes(connection(src,env).mode);
  });
  if(!row) {
    if(manual) throw new ValidationError('Source paused, busy, awaiting a feed or still cooling down. Refresh and check its next run.',409);
    return null;
  }
  const source=sources.find(s=>s.id===row.id)!;
  const conn=connection(source,env);
  const lease=crypto.randomUUID();
  const {offset,start,pending,rules,recovery}=cursorOf(row,conn.mode);
  const jiji = row.id==='jiji' && conn.mode==='index';
  const normal = scheduled && env.APP_ENV === 'preview' ? SCHEDULED_PREVIEW_LIMIT : CHECK_LIMIT;
  // Previously blocked sources restart gradually, including pre-upgrade failures.
  const ramp = jiji ? (row.failures ? 4 : recovery) : 0;
  const limit = ramp || normal;
  const budget = env.APP_ENV === 'preview' && conn.mode === 'index'
    ? previewBudget(now,limit,SCHEDULED_PREVIEW_LIMIT,row.last_result) : null;
  const claim=await db.prepare('UPDATE market_sources SET lease=?,lease_until=? WHERE id=? AND '+eligible+
    ' AND lease_until<=? AND next_run<=?' + (budget?.guard ?? ''))
    .bind(lease,now+3*60000,row.id,now,now,...(budget?.values ?? [])).run();
  if(!claim.meta.changes) {
    await budget?.onMiss(db);
    return null;
  }
  const writes:D1PreparedStatement[]=[];
  let cachedRules: SiteRules | undefined;
  const hadPending = pending.size > 0;
  const firstChecks: FirstCheck[] = [];
  const summary:Summary={...zero,note:''};
  let next=row.cursor,delay=20*60000,failed=false;
  let stage = 'Provider feed';
  const push=(sql:string,...values:(number|string|null)[])=>writes.push(db.prepare(sql).bind(...values,row.id,lease));
  try {
    if(conn.mode==='feed') {
      const batch=await readFeed(source,conn,offset,fetcher);
      const began=start||now;
      next=batch.next?JSON.stringify({mode:'feed',start:began,offset:batch.next}):'';
      delay=batch.next ? 10*60000 : 6*hour;
      summary.checked=batch.items.length;
      summary.ended=batch.items.filter(i=>i.ended).length;
      summary.active=summary.checked-summary.ended;
      push("INSERT INTO market_links(id,source,url,title,category,price,status,created_at,last_seen,last_checked,due) "+
        "SELECT value->>'id',?,value->>'url',value->>'title',value->>'category',value->>'price',"+
        "CASE WHEN value->>'ended' THEN 'ended' ELSE 'live' END,?,?,?,? FROM json_each(?) WHERE "+claimed+
        " ON CONFLICT(id) DO UPDATE SET url=excluded.url,title=excluded.title,category=excluded.category,price=excluded.price,"+
        "status=excluded.status,last_seen=excluded.last_seen,last_checked=excluded.last_checked,due=excluded.due,misses=0 "+
        "WHERE excluded.status='live' OR market_links.status<>'ended' OR market_links.price IS NOT excluded.price "+
        "OR market_links.url<>excluded.url OR market_links.title<>excluded.title OR market_links.category<>excluded.category",
        row.id,now,now,now,now+6*hour,JSON.stringify(batch.items));
      if(!batch.next) push("UPDATE market_links SET misses=misses+1,status=CASE WHEN misses>=1 THEN 'ended' ELSE 'missing' END,last_checked=? "+
        "WHERE source=? AND id LIKE '%:feed:%' AND status IN ('live','missing') AND last_seen<? AND last_checked<=? AND "+claimed,
        now,row.id,began,now-6*hour);
      summary.note=batch.next?'Feed page checked. More pages scheduled.':'Complete feed checked.';
    } else if(conn.mode==='index') {
      stage = 'Site rules (robots.txt)';
      const {allowed,cached}=await readSiteRules(source,fetcher,now,row.failures ? undefined : rules);
      cachedRules=cached;
      let lastRequest = Date.now();
      const spacing = jiji ? (ramp ? 4000 : 2500) : 1000;
      const get = async (url: URL) => {
        // Keep public requests sequential, at most one start per second. Tests inject a local transport.
        const wait = lastRequest + spacing - Date.now();
        if (fetcher === fetch && wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
        lastRequest = Date.now();
        const response = await request(fetcher, url, 2_800_000);
        if (challenge(response.body)) throw new SourceError('Source requested a human check. Waiting before retrying.', 6 * hour);
        return response;
      };

      // Separate the first-check queue from retries and published offers. A large
      // backlog of any one kind must not prevent the other two from moving.
      const select = (condition: string, limit: number) => db.prepare(
        "SELECT id,url,misses,status FROM market_links WHERE source=? AND hidden=0 AND due<=? " +
        "AND id NOT LIKE '%:feed:%' AND " + condition + " ORDER BY due,id LIMIT ?"
      ).bind(row.id, now, limit);
      const [rechecks, waiting, retries] = await db.batch<QueueItem>([
        select("status IN ('live','missing')", CHECK_LIMIT),
        select("status='queued' AND last_checked IS NULL", QUEUE_LIMIT),
        select("status='queued' AND last_checked IS NOT NULL", CHECK_LIMIT),
      ]);

      // A moderator can have materialised a pending link since the previous
      // run. Its stored hidden/status fields always take precedence.
      if (pending.size) {
        const known = await db.prepare('SELECT id FROM market_links WHERE id IN (SELECT value FROM json_each(?))')
          .bind(JSON.stringify([...pending.keys()])).all<{id:string}>();
        for (const existing of known.results) pending.delete(existing.id);
      }
      const queued = waiting.results;
      for (const {id,url} of pending.values()) queued.push({id,url,misses:0,status:'queued'});
      const saved = selectChecks(rechecks.results, queued, retries.results, limit);
      const firstNew = queued.length;
      const verify = async (item:QueueItem) => {
        const first = pending.get(item.id);
        const recordFirst = (status:FirstCheck['status'],due:number,price:number|null=null,misses=0) => {
          if (!first) return false;
          firstChecks.push({...first, status, price, due, misses});
          pending.delete(item.id);
          return true;
        };
        stage = 'Product verification';
        const url = secureUrl(item.url, source.host);
        if (!url || url.origin !== origin(source) || !allowed(url)) {
          if (!recordFirst('queued',now+day)) push('UPDATE market_links SET due=? WHERE id=? AND '+claimed,now+day,item.id);
          summary.uncertain++;
          return;
        }
        let page;
        try { page = await get(url); }
        catch (err) {
          // A refusal is about access, not the state of this offer. Keep
          // the link in its current queue until the source can be checked.
          if (err instanceof SourceError && (err.status===403 || err.status===429)) throw err;
          if (!recordFirst('queued',now+hour)) push('UPDATE market_links SET last_checked=?,due=? WHERE id=? AND '+claimed,now,now+hour,item.id);
          summary.uncertain++;
          if (err instanceof SourceError && err.isolated) return;
          throw err;
        }
        const status = pageStatus(source, url.href, page.status, page.body);
        summary.checked++;
        if (!status) {
          summary.uncertain++;
          const due = now+(item.status==='queued'?day:6*hour);
          if (!recordFirst('queued',due)) push('UPDATE market_links SET last_checked=?,due=? WHERE id=? AND '+claimed,now,due,item.id);
        } else if (status.state==='live') {
          summary.active++;
          if (recordFirst('live',now+day,status.price)) return;
          push("UPDATE market_links SET status='live',price=?,last_seen=?,last_checked=?,due=?,misses=0 WHERE id=? AND "+claimed,
            status.price,now,now,now+day,item.id);
        } else {
          const gone = status.state==='ended' || item.misses>=1;
          if (gone) summary.ended++; else summary.uncertain++;
          if (recordFirst(gone?'ended':'queued',now+6*hour,null,1)) return;
          push("UPDATE market_links SET status=?,misses=misses+1,last_checked=?,due=? WHERE id=? AND "+claimed,
            gone?'ended':item.status==='queued'?'queued':'missing',now,now+6*hour,item.id);
        }
      };

      // Check the saved queue first so a later catalogue failure still leaves useful progress.
      for (const item of saved) {
        if (!hasTime()) break;
        await verify(item);
      }
      const capacity = ramp && saved.length>=limit ? 0 : Math.min(DISCOVERY_LIMIT, QUEUE_LIMIT - queued.length);
      const paths: string[] = [];
      let dynamicCatalogue=false;
      const pageCount = source.pages!.length * (source.depth ?? 1);
      let index = Math.max(0, Math.floor(Number(offset) || 0)) % pageCount;
      const advance = () => {
        index = (index + 1) % pageCount;
        next = JSON.stringify({ mode: 'index', offset: String(index) });
      };
      // Only advance the cursor after processing a page. Failed network requests
      // resume at the same page. Redirects and restricted paths are never followed.
      for (let i = 0; i < Math.min(ramp ? 1 : 2, pageCount) && summary.found < capacity && hasTime(); i++) {
        const page = categoryPage(source, index);
        if (!allowed(page)) {
          paths.push(page.pathname + ' (restricted)');
          advance();
          continue;
        }
        stage = 'Catalogue ' + page.pathname;
        let result;
        try { result = await get(page); }
        catch (err) {
          if (!(err instanceof SourceError && err.isolated)) throw err;
          paths.push(page.pathname + ' (skipped)');
          advance();
          continue;
        }
        paths.push(page.pathname + page.search);
        const links = discoverLinks(source, result.body, allowed, page);
        if (row.id==='selloff' && !links.length && /<script\b/i.test(result.body) &&
            !/product-card-stretched-link|application\/ld\+json/i.test(result.body)) dynamicCatalogue=true;
        if (links.length) {
          const existing = await db.prepare('SELECT id FROM market_links WHERE id IN (SELECT value FROM json_each(?))')
            .bind(JSON.stringify(links.map(l=>l.id))).all<{id:string}>();
          const ids = new Set(existing.results.map(r=>r.id));
          const fresh = links.filter(l=>!ids.has(l.id) && !queued.some(q=>q.id===l.id)).slice(0,capacity-summary.found);
          if (fresh.length) {
            for (const link of fresh) {
              pending.set(link.id,{...link,created:now});
              queued.push({id:link.id,url:link.url,misses:0,status:'queued'});
            }
            summary.found += fresh.length;
          }
        }
        advance();
      }
      summary.note = paths.length ? 'Scanned ' + paths.join(', ') + '.' : 'Working through the saved queue.';
      if (!summary.found && !queued.length && !rechecks.results.length && !retries.results.length) {
        summary.note += dynamicCatalogue
          ? ' Selloff returned a JavaScript page without product cards. A rendered catalogue or approved feed is needed.'
          : ' No new product links. This site may need a catalogue feed.';
      }
      for (const item of queued.slice(firstNew, firstNew + limit - saved.length)) {
        if (!hasTime()) break;
        await verify(item);
      }
    }
  } catch(err) {
    // Do not advance a failed feed or mark listings sold on network errors.
    // Keep completed page checks to avoid retrying the same working links.
    failed=true;
    delay=Math.max(err instanceof SourceError?err.delay:hour,Math.min(12,2**Math.min(row.failures,4))*hour);
    summary.note=stage + ' — ' + (err instanceof SourceError?err.message:'Unexpected response. Check the source configuration.');
    if (jiji && err instanceof SourceError && err.status===403) {
      summary.note+=' Saved checks are on hold. Repeated denials may require Jiji to approve NaijaPagesBot or supply a feed.';
    }
  }
  // At this point each public-page statement updates one existing link.
  const report = budget ? {...summary,...budget.report(firstChecks.length,writes.length)} : summary;
  // Keep completed checks even on a partial failure. The inserts and the
  // updated backlog are committed atomically under the same source lease.
  if (firstChecks.length) {
    push("INSERT OR IGNORE INTO market_links(id,source,url,title,category,area,price,status,created_at,last_seen,last_checked,due,misses) "+
      "SELECT value->>'id',?,value->>'url',value->>'title',value->>'category',value->>'area',value->>'price',"+
      "value->>'status',value->>'created',CASE WHEN value->>'status'='live' THEN ? ELSE 0 END,?,value->>'due',value->>'misses' "+
      "FROM json_each(?) WHERE "+claimed,row.id,now,now,JSON.stringify(firstChecks));
  }
  if (hadPending || pending.size || (jiji && (rules || cachedRules || recovery || ramp))) {
    const state = next ? JSON.parse(next) : {};
    state.pending = pending.size ? [...pending.values()] : undefined;
    if (jiji) {
      state.rules=failed ? undefined : cachedRules;
      state.recovery=!failed && ramp && ramp<16 ? ramp*2 : undefined;
      if (state.rules || state.recovery) state.mode='index';
    }
    next = JSON.stringify(state);
    if (next==='{}') next='';
  }
  // Include elapsed time so long batches never shorten Retry-After.
  const finished = now + (fetcher === fetch ? Date.now() - beganAt : 0);
  const release=db.prepare("UPDATE market_sources SET cursor=?,last_run=?,last_result=?,failures=?,next_run=?,lease=NULL,lease_until=0 "+
    'WHERE id=? AND lease=? AND '+eligible).bind(next,now,JSON.stringify(report),failed?row.failures+1:0,finished+delay,row.id,lease);
  const results=await db.batch([...writes,release]);
  if(!results.at(-1)?.meta.changes) return null;
  const rowsWritten = results.reduce((n,r)=>n+r.meta.rows_written,claim.meta.rows_written);
  return {source:source.name,...summary,rowsWritten};
}

// Only admin views need the unverified backlog. Public reads keep using the
// original indexed table and never parse cursors or expose pending offers.
const pendingLinks = `SELECT j.value->>'id' AS id,s.id AS source,j.value->>'url' AS url,
  j.value->>'title' AS title,j.value->>'category' AS category,j.value->>'area' AS area,
  NULL AS price,0 AS last_seen,'queued' AS status,0 AS hidden,j.value->>'created' AS created_at
  FROM market_sources s,json_each(CASE WHEN json_valid(s.cursor) THEN s.cursor ELSE '{}' END,'$.pending') j
  WHERE NOT EXISTS (SELECT 1 FROM market_links m WHERE m.id=(j.value->>'id'))`;
const trackedLinks = `(SELECT id,source,url,title,category,area,price,last_seen,status,hidden,created_at
  FROM market_links UNION ALL ${pendingLinks})`;

export async function marketOverview(env:Bindings) {
  const [{results:rows},{results:counts},{results:pause}]=await env.DB.batch<Record<string,unknown>>([
    env.DB.prepare('SELECT * FROM market_sources ORDER BY id'),
    env.DB.prepare("SELECT source,count(*) AS total,sum(CASE WHEN "+live+" THEN 1 ELSE 0 END) AS active,"+
      "sum(CASE WHEN status='queued' AND hidden=0 THEN 1 ELSE 0 END) AS queued,"+
      "sum(CASE WHEN status='ended' THEN 1 ELSE 0 END) AS ended FROM "+trackedLinks+" GROUP BY source").bind(Date.now()-3*day),
    env.DB.prepare('SELECT global_paused FROM discovery_bot_settings WHERE id=?').bind('default'),
  ]);
  return {enabled:enabled(env)&&!pause[0]?.global_paused,sources:sources.map(s=>{
    const row=rows.find(r=>r.id===s.id) as unknown as State;
    const count=counts.find(r=>r.source===s.id);
    const mode=connection(s,env).mode;
    return {id:s.id,name:s.name,mode,paused:Boolean(row.paused),next:row.next_run,last:row.last_run,
      result:row.last_result?JSON.parse(row.last_result):null,active:mode==='index'||mode==='feed'?Number(count?.active||0):0,total:Number(count?.total||0),queued:Number(count?.queued||0),ended:Number(count?.ended||0)};
  })};
}

interface LinkQuery {
  query?: string;
  source?: string;
  page?: number;
  category?: string;
  view?: string;
  state?: string;
  price?: string;
  sort?: string;
}

export async function marketLinks(env: Bindings, params: LinkQuery, admin = false) {
  const page=Math.min(1000,Math.max(1,Math.floor(params.page||1)));
  const ids=sources.filter(s=>['index','feed'].includes(connection(s,env).mode)).map(s=>s.id);
  const conditions=admin?['1=1']:[live,'source IN (SELECT value FROM json_each(?))'];
  const args:(string|number)[]=admin?[]:[Date.now()-3*day,JSON.stringify(ids)];
  if(params.source) {conditions.push('source=?');args.push(params.source);}
  if(params.category){conditions.push('category=?');args.push(params.category);}
  const areaMatch = "replace(replace(lower(trim(area)),'-',' '),' state','') IN (SELECT value FROM json_each(?))";
  if (params.state) {
    conditions.push(areaMatch);
    args.push(JSON.stringify(marketAreas(params.state)));
  }
  const { min, max } = priceBounds(params.price);
  if (min !== undefined) { conditions.push('price >= ?'); args.push(min); }
  if (max !== undefined) { conditions.push('price <= ?'); args.push(max); }
  const term = params.query?.trim().slice(0, 80).toLowerCase();
  if (term) {
    const matches = ["instr(lower(title||' '||coalesce(area,'')||' '||category||' '||source),?)>0"];
    args.push(term);
    const providers = sources.filter(s => s.name.toLowerCase().includes(term)).map(s => s.id);
    if (providers.length) {
      matches.push('source IN (SELECT value FROM json_each(?))');
      args.push(JSON.stringify(providers));
    }
    if (marketState(term).toLowerCase() === term) {
      matches.push(areaMatch);
      args.push(JSON.stringify(marketAreas(term)));
    }
    conditions.push('(' + matches.join(' OR ') + ')');
  }
  const preview = !admin && params.view === 'preview';
  const grid = !admin && params.view === 'grid';
  const size = preview ? MARKET_PREVIEW_SIZE : grid ? MARKET_PAGE_SIZE : 12;
  const order = params.sort === 'priceAsc' ? 'price IS NULL, price ASC, '
    : params.sort === 'priceDesc' ? 'price IS NULL, price DESC, ' : '';
  const where = ' FROM ' + (admin ? trackedLinks : 'market_links') + ' WHERE ' + conditions.join(' AND ');
  const select = env.DB.prepare('SELECT id,source,url,title,category,area,price,last_seen AS seen,status,hidden' +
    where + ' ORDER BY ' + order + 'last_seen DESC,id LIMIT ? OFFSET ?').bind(...args, size + 1, (page - 1) * size);
  // The homepage needs totals for the category tiles without downloading the full catalogue.
  const statements = [select];
  if (page === 1 && (grid || preview)) {
    statements.push(env.DB.prepare('SELECT category, count(*) AS total' + where + ' GROUP BY category').bind(...args));
  }
  const [result, totals] = await env.DB.batch<Record<string, unknown>>(statements);
  return {
    items: result.results.slice(0, size).map(r => ({ ...r, provider: sources.find(s => s.id === r.source)?.name })),
    more: result.results.length > size,
    counts: totals && Object.fromEntries(totals.results.map(r => [String(r.category), Number(r.total)])),
  };
}

export async function moderateMarket(env:Bindings,admin:AuthSessionUser,body:Record<string,unknown>) {
  const {id,action}=body;
  const pause=action==='pause'||action==='resume';
  if(typeof id!=='string'||id.length>160||(!pause && action!=='hide' && action!=='restore')) throw new ValidationError('Invalid market action.');
  const db=env.DB;
  const statement=pause ? db.prepare('UPDATE market_sources SET paused=?,lease=NULL,lease_until=0 WHERE id=?')
    .bind(action==='pause'?1:0,id) : db.prepare('UPDATE market_links SET hidden=? WHERE id=?').bind(action==='hide'?1:0,id);
  // Materialise just the selected pending link so a concurrent background
  // insert cannot overwrite an admin hide or restore action.
  const ensureStored = action === 'hide' ? [db.prepare(
    "INSERT OR IGNORE INTO market_links(id,source,url,title,category,area,status,created_at,due) "+
    "SELECT id,source,url,title,category,area,status,created_at,created_at FROM ("+pendingLinks+") WHERE id=?"
  ).bind(id)] : [];
  const result=await db.batch([...ensureStored,statement,db.prepare("INSERT INTO audit_log(id,admin_id,admin_email,action,target_type,target_id,summary,created_at) "+
    "SELECT ?,?,?,?,?,?,?,? WHERE changes()=1").bind(crypto.randomUUID(),admin.id,admin.email,'market_'+action,pause?'market_source':'market_link',id,'Market watch '+action,Date.now())]);
  if(!result[ensureStored.length].meta.changes) throw new ValidationError('Source or listing not found.',404);
}
