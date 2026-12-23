import { useEffect, useState } from 'react';
import { ArrowUpRight, Globe2, Search } from 'lucide-react';
import { apiFetch } from '../lib/apiClient';
import { marketPrice, type MarketPage } from '../services/marketWatch';
import { MARKETPLACE_CATEGORIES } from '../data/marketplaceData';
import { Button } from './ui/Button';

export default function MarketLinks({initialCategory}:{initialCategory:string}) {
  const [category,setCategory]=useState(initialCategory);
  const [input,setInput]=useState('');
  const [q,setQuery]=useState('');
  const [page,setPage]=useState(1);
  const [rev,setRev]=useState(0);
  const [failed,setFailed]=useState(false);
  const [data,setData]=useState<MarketPage|null>(null);
  useEffect(()=>{
    const abort=new AbortController();
    setData(null);setFailed(false);
    const query=new URLSearchParams({q,category:category==='All'?'':category,page:String(page)});
    apiFetch<MarketPage>('/api/v1/marketplace/links?'+query,{signal:abort.signal})
      .then(r=>{if(!abort.signal.aborted)setData(r);})
      .catch(()=>{if(!abort.signal.aborted)setFailed(true);});
    return ()=>abort.abort();
  },[q,category,page,rev]);
  const field='w-full rounded-xl border border-ink-200 dark:border-ink-700 bg-white dark:bg-ink-900 py-3 px-3 text-sm';
  return <section aria-label="Listings from other websites" className="space-y-5 text-ink-900 dark:text-ivory">
    <header>
      <h2 className="text-2xl font-bold">Around the web</h2>
      <p className="mt-1 max-w-2xl text-sm leading-6 text-ink-600 dark:text-ink-300">
        These links open the original website. We check that the listing is online. Confirm availability and price with the seller before paying.
      </p>
    </header>
    <form className="grid gap-2 sm:grid-cols-[1fr_auto_auto] items-center" onSubmit={e=>{e.preventDefault();setQuery(input.trim());setPage(1);}}>
      <input placeholder="Search by product, location or website" aria-label="Search external listings" value={input} maxLength={80} onChange={e=>setInput(e.target.value)} className={field}/>
      <select aria-label="External listing category" className={field} value={category} onChange={e=>{setPage(1);setCategory(e.target.value);}}>
        {MARKETPLACE_CATEGORIES.map(c=><option key={c.key} value={c.key}>{c.label}</option>)}
      </select>
      <Button type="submit" leading={<Search size={16}/>}>Search</Button>
    </form>
    {failed?<p role="alert">Could not load external listings. <Button onClick={()=>setRev(rev+1)} size="sm" variant="outline">Retry</Button></p>
      :!data?<p role="status">Loading offers…</p>
      :!data.items.length?<div className="rounded-2xl border border-ink-200 dark:border-ink-700 text-center p-8">
        <Globe2 className="mx-auto mb-3 text-jade-600" size={28}/>
        <p>{q||category!=='All'?'No matching links. Try another search.':'No recently confirmed offers from other sites yet.'}</p>
        {(q||category!=='All')&&<Button className="mt-3" variant="outline" onClick={()=>{setQuery('');setInput('');setCategory('All');setPage(1);}}>Clear filters</Button>}
      </div>
      :<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {data.items.map(item=><a href={item.url} key={item.id} target="_blank" rel="noopener noreferrer nofollow"
          className="group rounded-2xl p-5 border border-ink-200 dark:border-ink-700 bg-white dark:bg-ink-900 hover:border-jade-600 transition-colors flex flex-col min-w-0">
          <div className="flex justify-between gap-2 items-center text-sm font-bold text-jade-700 dark:text-jade-300">
            <span>View on {item.provider}</span><ArrowUpRight size={18} aria-hidden="true"/>
          </div>
          <h3 className="mt-4 text-lg font-bold break-words">{item.title}</h3>
          <p className="mt-1 mb-5 text-sm text-ink-600 dark:text-ink-300">{[item.category,item.area].filter(Boolean).join(' · ')}</p>
          <div className="mt-auto border-t border-ink-100 dark:border-ink-700 pt-4">
            <strong className="text-xl">{marketPrice(item.price)}</strong>
            <p className="mt-1 text-xs text-ink-500 dark:text-ink-300">{item.status==='missing'?'Rechecking availability · ':''}Last seen {new Date(item.seen).toLocaleString('en-NG',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}</p>
          </div>
        </a>)}
      </div>}
    {(page>1||data?.more)&&<div className="flex justify-between items-center gap-1 text-sm">
      <Button variant="outline" size="sm" disabled={page===1} onClick={()=>setPage(page-1)}>Previous</Button>Page {page}
      <Button variant="outline" size="sm" disabled={!data?.more} onClick={()=>setPage(page+1)}>Next</Button>
    </div>}
  </section>;
}
