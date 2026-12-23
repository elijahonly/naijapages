import type { Bindings } from '../../types';

export const hour = 3_600_000;
export const sources = [
  { id:'jiji', name:'Jiji', host:'jiji.ng', pages:['/mobile-phones','/cars','/computers-and-laptops','/furniture','/tvs','/tablets','/shoes','/home-appliances'] },
  { id:'selloff', name:'Selloff', host:'selloff.ng', pages:['/'] },
  { id:'jumia', name:'Jumia', host:'jumia.com.ng' },
  { id:'konga', name:'Konga', host:'konga.com' },
  { id:'payporte', name:'PayPorte', host:'payporte.com' },
  { id:'kusnap', name:'Kusnap', host:'kusnap.com' },
  { id:'shop_later', name:'Shop & Pay Later', host:'' },
];
export type Source = typeof sources[number];
export type Candidate = { id:string; url:string; title:string; category:string; area:string|null };
export type Offer = Candidate & { price:number|null; ended:boolean };
export type Fetch = (url:string, init:RequestInit) => Promise<Response>;
export class SourceError extends Error {
  constructor(message:string, readonly delay = hour) { super(message); }
}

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
export function connection(source:Source, env:Bindings) {
  try {
    const feeds = JSON.parse(env.MARKET_FEEDS || '{}');
    const entry = feeds[source.id];
    if (!entry) return source.pages ? { mode:'index' as const } : { mode:'pending' as const };
    const host = source.host || String(entry.host || '');
    if (!/^(?:[a-z0-9-]+\.)+[a-z]{2,24}$/.test(host) || /\.(local|internal|localhost|invalid)$/.test(host)) throw new Error();
    const url = new URL(entry.url);
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash ||
        !(url.hostname === host || url.hostname.endsWith('.'+host))) throw new Error();
    return {mode:'feed' as const, url, host, token:typeof entry.token === 'string' ? entry.token : null};
  } catch { return {mode:'invalid' as const}; }
}

export async function request(fetcher:Fetch,url:URL, max:number, token?:string|null) {
  const controller = new AbortController();
  const timer = setTimeout(()=>controller.abort(), 6500);
  try {
    const res = await fetcher(url.href,{redirect:'manual',signal:controller.signal,
      headers:{'User-Agent':'NaijaPagesBot/1.0 (+https://naijapages.com.ng/contact)',
        ...(token ? { Authorization:'Bearer '+token } : {})}});
    if (res.status === 404 || res.status === 410) return {status:res.status,body:''};
    if (res.status !== 200) {
      const retry = res.headers.get('Retry-After') || '';
      const wait = /^\d+$/.test(retry) ? Number(retry)*1000 : Date.parse(retry)-Date.now();
      throw new SourceError('Source returned HTTP '+res.status+'. No automatic redirects.',
        Math.max(res.status===429 || res.status===403 ? 6*hour : hour,Number.isFinite(wait)?wait:0));
    }
    if (!res.body || Number(res.headers.get('content-length'))>max) throw new SourceError('Response empty or too large.');
    const reader=res.body.getReader(), decoder=new TextDecoder();
    let body='',size=0;
    while(true) {
      const {done,value}=await reader.read();
      if (done) break;
      size+=value.byteLength;
      if(size>max) { await reader.cancel(); throw new SourceError('Response too large.'); }
      body+=decoder.decode(value,{stream:true});
    }
    return {status:200,body:body+decoder.decode()};
  } catch(err) {
    if(err instanceof SourceError) throw err;
    throw new SourceError('Source unreachable or timed out. No removals.');
  } finally { clearTimeout(timer); }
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
function candidate(source:Source,url:URL):Candidate|null {
  if (prohibited.test(url.pathname) || url.pathname.length>230) return null;
  const jiji=url.pathname.match(/^\/([a-z0-9-]{2,48})\/([a-z-]+)\/([a-z0-9-]+)-([a-zA-Z0-9]{12,40})\.html$/i);
  const selloff=url.pathname.match(/^\/([a-z0-9-]+)-(\d{2,12})\/?$/i);
  const match=source.id==='jiji'?jiji:selloff;
  if(!match) return null;
  const slug=(jiji?jiji[3]:match[1]).toLowerCase();
  const section=jiji?jiji[2]:/iphone|infinix|tecno|samsung|redmi|phone|ipad/.test(slug)?'mobile-phones':
    /laptop|macbook|thinkpad/.test(slug)?'computers-and-laptops':/sofa|chair|table|wardrobe/.test(slug)?'furniture':
    /shoe|sneaker/.test(slug)?'shoes':/television|smart-tv/.test(slug)?'tvs':'';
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

export function discoverLinks(source:Source,body:string,allowed:(url:URL)=>boolean) {
  const links=new Map<string,Candidate>();
  for(const match of body.matchAll(/<a\b[^>]{0,1800}?\shref\s*=\s*["']([^"']{1,512})["']/gi)) {
    if(links.size>=30) break;
    try {
      const url=secureUrl(new URL(match[1],'https://'+source.host).href,source.host);
      if(!url || !allowed(url)) continue;
      const item=candidate(source,url);
      if(item) links.set(item.id,item);
    } catch { continue; }
  }
  return [...links.values()];
}

function naira(input:unknown) {
  const value=typeof input==='string'?Number(input.replace(/,/g,'')):input;
  return typeof value==='number' && Number.isFinite(value) && value>0 && value<1e12 ? Math.round(value) : null;
}

export function pageStatus(source:Source, url:string, status:number, body:string) {
  if(status===404 || status===410) return {state:'gone',price:null} as const;
  if(status!==200 || /<title[^>]*>[^<]*(?:access denied|just a moment|captcha|sign in|verify you are human)/i.test(body)) return null;
  const canonical=body.match(/<link\b(?=[^>]{0,500}\brel=["']canonical["'])[^>]{0,500}\bhref=["']([^"']+)["']/i)?.[1];
  if(canonical && canonical.split(/[?#]/)[0]!==url && canonical!==new URL(url).pathname) return null;
  const head=body.match(/<title[^>]*>([^<]{1,512})<\/title>/i)?.[1] || '';
  if(/\b(?:sold out|ad expired|ad removed|no longer available|listing expired|not found)\b/i.test(head)) return {state:'gone',price:null} as const;
  if(!canonical && !body.includes(new URL(url).pathname)) return null;
  // Scope availability to the primary product, never a recommended accessory.
  const products:Record<string,unknown>[]=[];
  for (const script of body.matchAll(/<script\b[^>]{0,512}type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const value=JSON.parse(script[1]);
      const graph=Array.isArray(value)?value:Array.isArray(value?.['@graph'])?value['@graph']:[value];
      for(const entry of graph) if(entry?.['@type']==='Product') products.push(entry);
    } catch { /* Ignore unrelated malformed metadata. */ }
  }
  const primary=products.find(p=>p.url===url) ?? (products.length===1 && !products[0].url ? products[0] : null);
  const offers=primary?.offers;
  const offer=Array.isArray(offers)?(offers.length===1?offers[0]:null):offers;
  const current=offer && (!offer.url || offer.url===url) ? offer:null;
  const availability=String(current?.availability || '').split('/').pop()?.toLowerCase();
  if(availability && ['outofstock','soldout','discontinued'].includes(availability)) return {state:'ended',price:null} as const;
  if(availability && availability!=='instock') return null;
  const titlePrice=head.match(/(?:₦|&#8358;|NGN)\s*([\d,]+(?:\.\d+)?)/i)?.[1];
  const numeric=current?.priceCurrency==='NGN'?current.price:null;
  if(!(availability==='instock' || (source.id==='jiji' && /Show contact|Make an offer|Start chat/i.test(body) && titlePrice) ||
     (source.id==='selloff' && /add to cart|contact seller|buy now/i.test(body) && (titlePrice||numeric)))) return null;
  return {state:'live',price:naira(titlePrice||numeric)} as const;
}
