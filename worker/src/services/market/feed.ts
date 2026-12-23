import {connection, prohibited, request, secureUrl, SourceError, type Fetch, type Offer, type Source} from './sources';

type Feed = Extract<ReturnType<typeof connection>,{mode:'feed'}>;

// A complete snapshot, or pages of one snapshot with a stable cursor. We never
// infer a withdrawal from an individual page or an empty, invalid response.
export async function readFeed(source:Source,feed:Feed,cursor:string,fetcher:Fetch) {
  if(cursor) feed.url.searchParams.set('cursor',cursor);
  const res=await request(fetcher,feed.url,1_500_000,feed.token);
  const invalid=()=>new SourceError('Expected a complete NGN feed or a valid page with a new cursor.');
  if(res.status!==200) throw invalid();
  let data;
  try {data=JSON.parse(res.body);} catch {throw invalid();}
  if(!Array.isArray(data?.items)||!data.items.length||data.items.length>200 ||
    !(data.next==null ? data.complete===true : typeof data.next==='string' &&
      /^[A-Za-z0-9_:.=-]{1,240}$/.test(data.next) && data.next!==cursor && !data.complete)) throw invalid();
  const urls=new Set<string>(), ids=new Set<string>();
  const items:Offer[]=[];
  for(const record of data.items) {
    if(!record || typeof record!=='object') throw invalid();
    const {id,title,category,price,currency,availability}=record;
    const url=secureUrl(record.url,feed.host);
    if(!url || url.pathname==='/' || !/^[a-z0-9_-]{1,100}$/i.test(String(id??'')) ||
       typeof title!=='string' || !title.trim() || title.length>145 || /[<>@\u0000-\u001f]|\d{10,}/.test(title) ||
       typeof category!=='string' || !category.trim() || category.length>55 || /[<>@]/.test(category) ||
       currency!=='NGN' || !Number.isFinite(price) || price<1 || price>=1e12 ||
       !['in_stock','out_of_stock','sold','removed'].includes(availability)) throw invalid();
    url.hash='';
    if(prohibited.test(title+' '+category)) throw invalid();
    if(urls.has(url.href)||ids.has(String(id))) throw invalid();
    urls.add(url.href); ids.add(String(id));
    items.push({id:source.id+':feed:'+id,url:url.href,title:title.trim(),category:category.trim(),
      area:null,price:Math.round(price),ended:availability!=='in_stock'});
  }
  return {items,next:(data.next??'') as string};
}
