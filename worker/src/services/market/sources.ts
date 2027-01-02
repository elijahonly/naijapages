import type { Bindings } from '../../types';

export const hour = 3_600_000;
export interface Source {
  id: string;
  name: string;
  host: string;
  www?: boolean;
  pages?: string[];
  depth?: number;
  requiresApproval?: boolean;
}

export const sources: Source[] = [
  { id:'jiji', name:'Jiji', host:'jiji.ng', depth:8,
    pages:['/mobile-phones','/cars','/computers-and-laptops','/furniture','/tvs','/tablets','/shoes','/home-appliances'] },
  { id:'selloff', name:'Selloff', host:'selloff.ng',
    pages:['/products','/phones-and-tablets/mobile-phones','/electronics','/phones-and-tablets/tablets'] },
  { id:'jumia', name:'Jumia', host:'jumia.com.ng', www:true, depth:6,
    pages:['/smartphones/','/laptops/','/televisions/','/home-office-appliances/'] },
  { id:'konga', name:'Konga', host:'konga.com', www:true, requiresApproval:true, depth:4,
    pages:['/category/mobile-phones-5297','/category/laptops-5230'] },
  { id:'payporte', name:'PayPorte', host:'payporte.com', depth:5,
    pages:['/collections/new','/collections/dresses','/collections/shoes','/collections/all'] },
  { id:'kusnap', name:'Kusnap', host:'kusnap.com', pages:['/'] },
  { id:'shop_later', name:'Shop & Pay Later', host:'' },
];

export const origin = (s: Source) => 'https://' + (s.www ? 'www.' : '') + s.host;

export function categoryPage(source: Source, offset: number) {
  const paths = source.pages!;
  const index = offset % (paths.length * (source.depth ?? 1));
  const url = new URL(paths[index % paths.length], origin(source));
  const number = Math.floor(index / paths.length) + 1;
  if (number > 1) url.searchParams.set('page', String(number));
  return url;
}
export type Candidate = { id:string; url:string; title:string; category:string; area:string|null };
export type Offer = Candidate & { price:number|null; ended:boolean };
export type Fetch = (url:string, init:RequestInit) => Promise<Response>;
export class SourceError extends Error {
  constructor(message:string, readonly delay = hour, readonly isolated = false, readonly status?: number) { super(message); }
}
export const botAgent = 'NaijaPagesBot/1.0 (+https://naijapages.com.ng/contact)';

export function secureUrl(value:unknown, host:string) {
  if (typeof value !== 'string' || value.length > 1024 || /[\s\\]/.test(value)) return null;
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.port ||
        (u.hostname !== host && u.hostname !== 'www.' + host)) return null;
    return u;
  } catch { return null; }
}

// Feeds must be provisioned in the Worker's secrets. No user-submitted fetch URLs.
export function connection(source:Source, env:Pick<Bindings,'MARKET_FEEDS'>) {
  try {
    const feeds = JSON.parse(env.MARKET_FEEDS || '{}');
    const entry = feeds[source.id];
    if (!entry) return source.pages && !source.requiresApproval ? { mode:'index' as const } : { mode:'pending' as const };
    // A provider-specific opt-in is separate from a feed. Never turn a broken feed into a crawl.
    if (source.requiresApproval && entry.publicIndex === true && !entry.url && !entry.token) return { mode:'index' as const };
    const host = source.host || String(entry.host || '');
    if (!/^(?:[a-z0-9-]+\.)+[a-z]{2,24}$/.test(host) || /\.(local|internal|localhost|invalid)$/.test(host)) throw new Error();
    const url = new URL(entry.url);
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash ||
        !(url.hostname === host || url.hostname.endsWith('.'+host))) throw new Error();
    return {mode:'feed' as const, url, host, token:typeof entry.token === 'string' ? entry.token : null};
  } catch { return {mode:'invalid' as const}; }
}

export async function request(fetcher:Fetch,url:URL, max:number, feed?:{token:string|null}) {
  const controller = new AbortController();
  const timer = setTimeout(()=>controller.abort(), 6500);
  try {
    const res = await fetcher(url.href,{redirect:'manual',signal:controller.signal,
      headers:{'User-Agent':botAgent,
        'Accept': feed ? 'application/json' : url.pathname==='/robots.txt' ? 'text/plain,*/*;q=0.1' : 'text/html,application/xhtml+xml',
        ...(feed?.token ? { Authorization:'Bearer '+feed.token } : {})}});
    if (res.status === 404 || res.status === 410) {
      await res.body?.cancel();
      return {status:res.status,body:''};
    }
    if (res.status !== 200) {
      await res.body?.cancel();
      const retry = res.headers.get('Retry-After') || '';
      const wait = /^\d+$/.test(retry) ? Number(retry)*1000 : Date.parse(retry)-Date.now();
      throw new SourceError(res.status===403 ? 'Source denied access (HTTP 403). Waiting before retrying.' :
          res.status===429 ? 'Source rate limit reached (HTTP 429). Waiting before retrying.' :
          'Source returned HTTP '+res.status+'. No automatic redirects.',
        Math.max(res.status===429 || res.status===403 ? 6*hour : hour,Number.isFinite(wait)?wait:0),
        res.status >= 300 && res.status < 400 && !retry,res.status);
    }
    if (!res.body || Number(res.headers.get('content-length'))>max) {
      await res.body?.cancel();
      throw new SourceError('Response empty or too large.',hour,true);
    }
    const reader=res.body.getReader(), decoder=new TextDecoder();
    let body='',size=0;
    while(true) {
      const {done,value}=await reader.read();
      if (done) break;
      size+=value.byteLength;
      if(size>max) { await reader.cancel(); throw new SourceError('Response too large.',hour,true); }
      body+=decoder.decode(value,{stream:true});
    }
    return {status:200,body:body+decoder.decode(),headers:res.headers};
  } catch(err) {
    if(err instanceof SourceError) throw err;
    throw new SourceError('Source unreachable or timed out. No removals.');
  } finally { clearTimeout(timer); }
}

export type SiteRules = {text:string; expires:number};

// Reuse a small successful robots response only for the freshness period
// published by Jiji. A rejected request must never fall back to stale rules.
export async function readSiteRules(source: Source, fetcher: Fetch, now: number, previous?: SiteRules) {
  if (source.id==='jiji' && previous && previous.expires>now && previous.expires<=now+6*hour &&
      typeof previous.text==='string') {
    return {allowed:robotRules(previous.text),cached:previous};
  }
  const response = await request(fetcher,new URL('/robots.txt',origin(source)),256000);
  if (response.status===404) return {allowed:()=>true};
  const allowed=robotRules(response.body);
  if (source.id!=='jiji' || response.body.length>8192) return {allowed};
  const policy=response.headers?.get('cache-control') ?? '';
  const sent=Date.parse(response.headers?.get('date') ?? '');
  const age=Math.max(Number(response.headers?.get('age') ?? 0),Number.isFinite(sent) ? (now-sent)/1000 : 0);
  const lifetime=Number(policy.match(/(?:^|,)\s*max-age\s*=\s*"?(\d+)"?\s*(?:,|$)/i)?.[1]);
  if (!Number.isFinite(lifetime) || !Number.isFinite(age) || age<0 || lifetime<=age ||
      /no-cache|no-store|private/i.test(policy)) return {allowed};
  return {allowed,cached:{text:response.body,expires:now+Math.min(6*hour,(lifetime-age)*1000)}};
}

// Match applicable groups, including wildcards and end anchors. Unknown bot
// challenges, unavailable rules and unsupported crawl delays fail closed.
export function robotRules(body:string) {
  if (!/^\s*user-agent\s*:/im.test(body) || /<html/i.test(body)) throw new SourceError('Could not verify robots.txt.',6*hour);
  const groups:{agents:string[];rules:{allow:boolean;path:string}[];delay:boolean}[]=[];
  for(const line of body.split(/\r?\n/)) {
    const [key,...rest]=line.split('#')[0].split(':');
    const field=key.trim().toLowerCase(), v=rest.join(':').trim();
    let group=groups.at(-1);
    if(field==='user-agent' && v) {
      if(!group || group.rules.length || group.delay) groups.push(group={agents:[],rules:[],delay:false});
      group.agents.push(v.toLowerCase());
    } else if(group && (field==='allow'||field==='disallow')) {
      group.rules.push({allow:field==='allow',path:v});
    } else if(group && field==='crawl-delay' && Number(v)>0) group.delay=true;
  }
  const specific=groups.filter(g=>g.agents.includes('naijapagesbot'));
  const applicable=specific.length?specific:groups.filter(g=>g.agents.includes('*'));
  if(applicable.some(g=>g.delay)) throw new SourceError('Source requests a longer crawl interval. Use a feed.',24*hour);
  return (url:URL)=>{
    const route=url.pathname+url.search;
    let best=-1,allowed=true;
    for(const {allow,path} of applicable.flatMap(g=>g.rules)) {
      if(!path || path.length<best) continue;
      // Linear wildcard matching avoids compiling remote text as a regexp.
      const exact=path.endsWith('$'), pattern=exact?path.slice(0,-1):path;
      const parts=pattern.split('*');
      if(!route.startsWith(parts[0])) continue;
      let end=parts[0].length;
      const ok=parts.slice(1).every((part,i)=>{
        const at=exact && i===parts.length-2 ? route.length-part.length : route.indexOf(part,end);
        if(at<end || !route.startsWith(part,at)) return false;
        end=at+part.length; return true;
      });
      if(ok && (!exact||end===route.length) && (path.length>best||allow)) {best=path.length;allowed=allow;}
    }
    return allowed;
  };
}

const sections:Record<string,string>={
  'mobile-phones':'Phones & Tablets', tablets:'Phones & Tablets', cars:'Vehicles', furniture:'Home, Furniture & Living',
  'computers-and-laptops':'Electronics & Appliances',tvs:'Electronics & Appliances','home-appliances':'Electronics & Appliances',
  shoes:'Fashion & Beauty',
};
export const prohibited=/\b(?:weapon|pistol|gun|rifle|ammo|firearm|drugs?|cannabis|loan|crypto|passport|porn|escort|vape|tobacco|cigarettes?|betting|replica|counterfeit)\b|\d{9,}|@/i;
const pretty=(s:string)=>s.replace(/-/g,' ').replace(/\b\w/g,x=>x.toUpperCase());

function sectionFor(slug: string) {
  if (/\b(laptop|macbook|thinkpad|notebook|elitebook|pavilion|vivobook|chromebook|dell-latitude|acer-nitro)\b/.test(slug)) return 'computers-and-laptops';
  if (/\b(sofa|chair|table|wardrobe|mattress|cabinet)\b/.test(slug)) return 'furniture';
  if (/\b(shoe[s]?|sneakers?|sandals?|heels?|slippers?)\b/.test(slug)) return 'shoes';
  if (/\b(television|smart-tv|tv|hdtv|oled|qled)\b/.test(slug)) return 'tvs';
  if (/\b(washer|blender|microwave|inverter|freezer|fridge|refrigerator|dryer|kettle|washing-machine|air-fryer|fan|speaker)\b/.test(slug)) return 'home-appliances';
  if (/\b(ipad|tablet|tablets|galaxy-tab)\b/.test(slug)) return 'tablets';
  if (/\b(iphone[s]?|infinix|tecno|samsung|redmi|phone[s]?|itel|smartphone|oppo|galaxy|pixel|android|nokia|xiaomi|realme)\b/.test(slug)) return 'mobile-phones';
  return '';
}

function catalogueCandidate(source: Source, url: URL, page?: URL): Candidate | null {
  const path = url.pathname;
  const jumia = source.id === 'jumia' && path.match(/^\/([a-z0-9._-]+)-(\d{5,12})\.html$/i);
  const konga = source.id === 'konga' && path.match(/^\/product\/(?:([a-z0-9._-]+)-)?(\d{5,12})\/?$/i);
  const payporte = source.id === 'payporte' && path.match(/^\/(?:collections\/[a-z0-9-]+\/)?products\/([a-z0-9-]+)\/?$/i);
  const kusnap = source.id === 'kusnap' && path.match(/^\/(?:products?|items?|ads?|listings?|product-details)\/([a-z0-9_-]{3,150})(?:\/([a-z0-9_-]{3,90}))?\/?$/i);
  const match = jumia || konga || payporte || kusnap;
  if (!match) return null;
  const slug = (match[1] || '').toLowerCase();
  if (prohibited.test(slug) || /(?:^|-)(?:cases?|covers?|screen-protector|replacement|repair|pouch|charger|earphones?|power-bank|cables?)(?:-|$)/.test(slug)) return null;
  const sectionsByPage: Record<string, string> = {
    '/smartphones/':'mobile-phones', '/laptops/':'computers-and-laptops', '/televisions/':'tvs',
    '/home-office-appliances/':'home-appliances', '/category/mobile-phones-5297':'mobile-phones',
    '/category/laptops-5230':'computers-and-laptops',
  };
  const section = sectionFor(slug) || sectionsByPage[page?.pathname ?? ''];
  const category = payporte ? 'Fashion & Beauty' : sections[section];
  if (!category || !slug || (!match[2] && slug.length + source.id.length + 1 > 160) || slug.length > 180 || !/[a-z]/.test(slug)) return null;
  const title = pretty(slug.replace(/[-_]+/g,'-')).replace(/\bIphone\b/g,'iPhone').replace(/\b(\d+)(gb|tb)\b/gi, s=>s.toUpperCase())
    .slice(0,110).trim();
  const key = match[2] || slug;
  return { id:source.id+':'+key, url:url.href, title, category, area:null };
}

function candidate(source:Source,url:URL,page?:URL,selloffCard=false):Candidate|null {
  if (url.pathname.length>230) return null;
  if (source.id !== 'jiji' && source.id !== 'selloff') return catalogueCandidate(source,url,page);
  if (prohibited.test(url.pathname)) return null;
  const jiji=source.id==='jiji' && url.pathname.match(/^\/([a-z0-9-]{2,48})\/([a-z-]+)\/([a-z0-9-]+)-([a-zA-Z0-9]{12,40})\.html$/i);
  // Some Selloff cards have no numeric id. A model number such as "20"
  // must not collapse different products into one record.
  const selloff=source.id==='selloff' && (url.pathname.match(/^\/([a-z0-9-]+)-(\d{4,8})\/?$/i)
    || (selloffCard && url.pathname.match(/^\/([a-z0-9-]{3,140})\/?$/i)));
  const match=jiji||selloff;
  if(!match) return null;
  const slug=(jiji?jiji[3]:match[1]).toLowerCase();
  const section=jiji?jiji[2]:sectionFor(slug);
  if(!Object.hasOwn(sections,section)) return null;
  // Index destination links using a short label assembled from product facts.
  // Do not store seller identities, free text, photos, phone numbers or descriptions.
  const brand=slug.match(/\b(apple|iphone|ipad|samsung|infinix|nokia|google|tecno|xiaomi|redmi|huawei|itel|oppo|honda|toyota|ford|kia|lexus|mercedes|hyundai|nissan|mazda|bmw|dell|lenovo|asus|hp|acer|macbook|lg|hisense|sony|nike|adidas|puma)\b/)?.[0];
  const model=slug.match(/\b(?:iphone|galaxy|redmi|note|pixel|camry|corolla|civic|accord|macbook|pavilion|thinkpad|elitebook|probook|smart|spark|hot)(?:-[a-z]?\d{1,4}[a-z]?)?(?:-pro|-plus|-ultra|-max|-air){0,2}\b/)?.[0];
  const capacity=slug.match(/\b(\d{1,4})-?(gb|tb)\b/)?.[0].replace('-','').toUpperCase();
  const product=section==='cars'?'Car':section==='mobile-phones'?'Phone':section==='computers-and-laptops'?'Computer':pretty(section);
  const label=[brand && !model?.startsWith(brand)?pretty(brand):'',model?pretty(model):product,capacity].filter(Boolean).join(' ');
  return {id:source.id+':'+match.at(-1),url:url.origin+url.pathname,title:label.replace(/\bIphone\b/,'iPhone'),
    category:sections[section],area:jiji?pretty(jiji[1]):null};
}

// Accept only same-origin product pages, including when an index supplies absolute links.
// Always check the path that will be fetched, after dropping tracking parameters.
export function discoverLinks(source:Source,body:string,allowed:(url:URL)=>boolean,page?: URL) {
  const links=new Map<string,Candidate>();
  const add = (href: unknown, selloffCard=false) => {
    if (typeof href !== 'string' || href.length > 512 || links.size >= 60) return;
    try {
      const url=secureUrl(new URL(href,page ?? origin(source)).href,source.host);
      if(!url || url.origin!==origin(source)) return;
      url.search=''; url.hash='';
      if (source.id==='payporte') url.pathname=url.pathname.replace(/^\/collections\/[a-z0-9-]+\/products\//i,'/products/');
      if(!allowed(url)) return;
      const item=candidate(source,url,page,selloffCard);
      if(item && !links.has(item.id)) links.set(item.id,item);
    } catch { /* Bad URL, skip it. */ }
  };
  for(const match of body.matchAll(/<a\b[^>]{0,1800}?\shref\s*=\s*["']([^"']{1,512})["']/gi)) {
    add(match[1],source.id==='selloff' && /\bproduct-card-stretched-link\b/i.test(match[0]));
    if(links.size>=60) break;
  }
  // Some storefronts provide a structured catalogue instead of rendered product cards.
  for (const entry of structuredData(body)) {
    if (entry?.['@type']==='Product') add(entry.url,true);
    if (entry?.['@type']!=='ItemList' || !Array.isArray(entry.itemListElement)) continue;
    for (const row of entry.itemListElement.slice(0,120)) add(row?.url ?? row?.item?.url ?? row?.item,true);
  }
  return [...links.values()];
}

function structuredData(body:string) {
  const entries: Record<string,unknown>[] = [];
  for (const script of body.matchAll(/<script\b[^>]{0,512}type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    if (script[1].length>500000) continue;
    try {
      const value=JSON.parse(script[1]);
      const graph=Array.isArray(value)?value:Array.isArray(value?.['@graph'])?value['@graph']:[value];
      for(const entry of graph.slice(0,150)) if(entry && typeof entry==='object') entries.push(entry);
    } catch { /* Ignore unrelated malformed metadata. */ }
  }
  return entries;
}

function naira(input:unknown) {
  const value=typeof input==='string'?Number(input.replace(/,/g,'')):input;
  return typeof value==='number' && Number.isFinite(value) && value>0 && value<1e12 ? Math.round(value) : null;
}

function productUrl(raw: unknown, expected: string) {
  if (typeof raw !== 'string' || !raw) return false;
  try {
    const link = new URL(raw, expected);
    return !link.username && !link.password && link.origin+link.pathname === expected;
  } catch { return false; }
}

function productMeta(body: string) {
  const meta = new Map<string,string>();
  for (const m of body.slice(0,160000).matchAll(/<meta\b[^>]{1,900}>/gi)) {
    const key = m[0].match(/\b(?:property|name|itemprop)=["']([^"']+)["']/i)?.[1].toLowerCase();
    const value = m[0].match(/\bcontent=["']([^"']+)["']/i)?.[1];
    if (key && value && !meta.has(key)) meta.set(key,value);
  }
  return meta;
}

type ProductOffer = { availability?:unknown; url?:unknown; price?:unknown; priceCurrency?:unknown; lowPrice?:unknown };
const availability = (value: unknown) => String(value ?? '').split('/').pop()!.toLowerCase().replace(/[\s_-]/g,'');
const sold = new Set(['outofstock','soldout','discontinued']);
export const challenge = (body:string) => /<title[^>]*>[^<]*(?:access denied|just a moment|captcha|sign in|verify you are human|security check|attention required)/i.test(body);

function selloffStatus(body:string, head:string, url:string, canonical:boolean) {
  // Match only the primary item, excluding related cards and the permanent
  // "Report as Unavailable" button on every Selloff detail page.
  const start=body.search(/<h1\b[^>]{0,300}\bproduct-title\b/i);
  if (start<0) return null;
  const block=body.slice(start,start+32000).split(/<h2\b|<footer\b|related products|similar items|safety tips/i)[0]
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'');
  const title=block.match(/^<h1\b[^>]*>([^<]{1,300})<\/h1>/i)?.[1].trim();
  if (!title || !head.toLowerCase().endsWith('| selloff.ng')) return null;
  if (!canonical) {
    const slug=title.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
    const path=new URL(url).pathname.slice(1).replace(/\/$/,'');
    if (!slug || head.split('|')[0].trim()!==title || (path!==slug && path.replace(/-\d{4,8}$/,'')!==slug)) return null;
  }
  if (/\b(sold out|out of stock|no longer available|item unavailable|item sold)\b/i.test(block)) return null;
  const price=naira(block.match(/<span\b[^>]{0,300}\bfinal-price\b[^>]*>\s*(?:₦|&#8358;|NGN)\s*([\d,]+(?:\.\d+)?)/i)?.[1]);
  const action=/<button\b(?![^>]*\bdisabled\b)[^>]{0,450}>\s*(?:Send Message to Seller|Buy with Escrow)\s*<\/button>/i.test(block);
  return price && action ? {state:'live',price} as const : null;
}

export function pageStatus(source:Source, url:string, status:number, body:string) {
  if(status===404 || status===410) return {state:'gone',price:null} as const;
  if(status!==200 || challenge(body)) return null;
  const canonical=body.match(/<link\b(?=[^>]{0,500}\brel=["']canonical["'])[^>]{0,500}\bhref=["']([^"']+)["']/i)?.[1];
  const meta = productMeta(body);
  const identity = canonical || meta.get('og:url');
  if (identity && !productUrl(identity,url)) return null;
  const head=body.match(/<title[^>]*>([^<]{1,512})<\/title>/i)?.[1] || '';
  if(/\b(?:sold out|ad expired|ad removed|no longer available|listing expired|not found)\b/i.test(head)) return {state:'gone',price:null} as const;
  const products=structuredData(body).filter(entry=>entry['@type']==='Product');
  const primary=products.find(p=>productUrl(p.url,url)) ?? (products.length===1 && !products[0].url ? products[0] : null);
  if (source.id==='selloff' && !primary?.offers) {
    const card=selloffStatus(body,head,url,!!identity);
    if (card) return card;
  }
  if(!identity && !productUrl(primary?.url,url) && !body.includes(new URL(url).pathname)) return null;

  // Scope structured data to the primary product. A sold variant does not retire other sizes or colours.
  const raw = primary?.offers;
  const offers: ProductOffer[] = (Array.isArray(raw) ? raw : [raw]).filter(o => o && typeof o==='object');
  const current = offers.filter(o=>!o.url || productUrl(o.url,url));
  if (offers.length && !current.length) return null;
  const active = current.filter(o=>availability(o.availability)==='instock');
  if(current.length && current.length===offers.length && current.every(o=>sold.has(availability(o.availability)))) {
    return {state:'ended',price:null} as const;
  }
  const prices = active.map(o=>o.priceCurrency==='NGN'?naira(o.price ?? o.lowPrice):null).filter((p):p is number=>p!==null);
  const titlePrice = naira(head.match(/(?:₦|&#8358;|NGN)\s*([\d,]+(?:\.\d+)?)/i)?.[1]);
  if(active.length) {
    if (active.every(o=>o.priceCurrency && o.priceCurrency!=='NGN')) return null;
    return {state:'live',price:prices.length?Math.min(...prices):titlePrice} as const;
  }
  if (current.some(o=>o.availability)) return null;
  if (source.id==='jiji' && /Show contact|Make an offer|Start chat/i.test(body) && titlePrice) {
    return {state:'live',price:titlePrice} as const;
  }

  if (!identity) return null;
  const currency=meta.get('product:price:currency') ?? meta.get('og:price:currency');
  const amount=meta.get('product:price:amount') ?? meta.get('og:price:amount');
  const offer=current.find(o=>o.priceCurrency==='NGN');
  const price=naira(offer?.price) ?? (currency==='NGN'?naira(amount):null) ?? titlePrice;
  const stock=availability(meta.get('product:availability') ?? meta.get('og:availability'));
  if(sold.has(stock)) return {state:'ended',price:null} as const;
  if(stock==='instock' && price) return {state:'live',price} as const;
  if(stock) return null;
  // Fallback for stores without JSON-LD. Require a current price and a purchase
  // action in the main product block, away from navigation and recommendations.
  const start=body.search(/<h1\b/i);
  if(start<0) return null;
  const area=body.slice(start,start+32000).split(/<h2\b|<footer\b|related products|you may also like|similar items/i)[0]
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,' ').replace(/<(s|del)\b[^>]*>[\s\S]*?<\/\1>/gi,' ')
    .replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/\s+/g,' ');
  if (/\b(?:out of stock|sold out|no longer available|unavailable)\b/i.test(area)) return null;
  const localPrice=price ?? naira(area.match(/(?:₦|&#8358;|NGN)\s*([\d,]+(?:\.\d+)?)/i)?.[1]);
  if (!localPrice || !/\b(?:add to cart|contact seller|buy now)\b/i.test(area)) return null;
  if(source.id==='jumia' && !/\b(?:in stock|units? left|items? left)\b/i.test(area)) return null;
  return {state:'live',price:localPrice} as const;
}
