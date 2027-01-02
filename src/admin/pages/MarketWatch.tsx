import { useState } from 'react';
import { ArrowUpRight, Pause, Play, RefreshCw } from 'lucide-react';
import { apiFetch } from '../../lib/apiClient';
import { friendlyError } from '../../lib/errors';
import { marketPrice, marketStatus, type MarketPage } from '../../services/marketWatch';
import { useAdminQuery } from '../api';
import { Badge, Btn, Card, ErrorNote, formatDate, inputCls, Spinner } from '../ui';

type Report={found:number;checked:number;active:number;ended:number;uncertain:number;note:string};
type Source={
  id:string;name:string;mode:'pending'|'invalid'|'index'|'feed';paused:boolean;
  last:number;next:number;result:Report|null;active:number;ended:number;total:number;queued:number;
};
interface Status extends MarketPage { enabled:boolean;sources:Source[] }
const url='/api/v1/admin/market-watch';
const detail='text-xs leading-5 text-slate-500 dark:text-slate-400';
const message=(r:Report)=>(r.found?r.found+' new links · ':'')+r.checked+' checked · '+r.active+' active · '+r.ended+' ended · '+r.uncertain+' uncertain';

export default function MarketWatch(){
  const [source,setSource]=useState('');
  const [page,setPage]=useState(1);
  const [busy,setBusy]=useState('');
  const [failure,setFailure]=useState('');
  const [outcome,setOutcome]=useState('');
  const {data,loading,error,reload}=useAdminQuery(()=>apiFetch<Status>(url+'?'+new URLSearchParams({source,page:String(page)})),
    {enabled:false,sources:[],items:[],more:false},[source,page]);
  async function change(action:string,id:string){
    if(busy) return;
    setBusy(id);setFailure('');setOutcome('');
    try {
      const {result}=await apiFetch<{result:(Report & {source:string})|null}>(url,{method:'POST',body:{action,id}});
      if(result) setOutcome(result.source+' · '+message(result)+'. '+result.note);
      else setOutcome(({pause:'Source paused.',resume:'Source resumed.',hide:'Link hidden.',restore:'Link restored to automatic checks.'} as Record<string,string>)[action]);
    }catch(err){setFailure(friendlyError(err,'Could not update the marketplace bot.'));}
    finally {setBusy('');reload();}
  }
  if(!data.sources.length && loading) return <Spinner/>;
  if(error) return <ErrorNote>{error} <button onClick={reload}>Try again</button></ErrorNote>;
  const ready=data.sources.filter(s=>s.mode==='index'||s.mode==='feed');
  const pending=data.sources.filter(s=>!ready.includes(s));
  return <section className="space-y-4 text-slate-900 dark:text-slate-100">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="max-w-2xl">
        <h2 className="font-extrabold text-lg">Marketplace bot</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400">Every 5 minutes the bot picks a source that’s due. It can find up to 60 new links per run and saves unfinished checks for later. Only confirmed offers appear in the marketplace.</p>
      </div>
      <Btn onClick={reload} disabled={!!busy} icon={<RefreshCw size={14}/>}>Refresh</Btn>
    </div>
    {!data.enabled && <ErrorNote>Checks are off. Check the global bot pause and deployment settings.</ErrorNote>}
    {failure && <ErrorNote>{failure}</ErrorNote>}
    {outcome && <p role="status" className="rounded-xl px-4 py-3 text-sm bg-slate-100 dark:bg-slate-800">{outcome}</p>}
    <div className="grid gap-3 lg:grid-cols-2">
      {ready.map(s=><Card key={s.id} className="p-4 space-y-3 min-w-0">
        <div className="flex justify-between items-center gap-2 flex-wrap">
          <h3 className="font-extrabold">{s.name}</h3>
          {s.paused ? <Badge tone="amber">Paused</Badge> :
            s.result?.note.includes('HTTP 403') ? <Badge tone="amber">Access denied</Badge> :
            s.result?.note.includes('HTTP 429') ? <Badge tone="amber">Rate limited</Badge> :
            <Badge tone={s.active?'green':'slate'}>{s.mode==='feed'?'Approved feed':s.active?'Public links':s.last?'No visible offers':'Awaiting first check'}</Badge>}
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{[[s.active,'Visible'],[s.queued ?? 0,'Awaiting checks'],[s.total,'Tracked'],[s.ended,'Ended']].map(([n,label])=>
          <div key={label}><b className="text-xl tabular-nums">{n}</b><p className={detail}>{label}</p></div>)}</div>
        <div className={detail}>
          {s.result && <p className="font-semibold text-slate-700 dark:text-slate-200">{s.result.note} {message(s.result)}</p>}
          {s.id==='jiji' && s.result?.note.includes('HTTP 403') && <a href="https://jiji.ng/faq" target="_blank" rel="noopener noreferrer" className="underline">Contact Jiji about bot access</a>}
          <p>{s.last?'Last run '+formatDate(s.last):'Waiting for first check'}</p>
          {!s.paused && data.enabled && <p>{s.next>Date.now()?'Next eligible '+formatDate(s.next):'Ready for the next check'}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Btn variant="primary" onClick={()=>change('run',s.id)} loading={busy===s.id} disabled={!!busy||s.paused||!data.enabled||s.next>Date.now()}>Check now</Btn>
          <Btn onClick={()=>change(s.paused?'resume':'pause',s.id)} disabled={!!busy} icon={s.paused?<Play size={13}/>:<Pause size={13}/>}>{s.paused?'Resume':'Pause'}</Btn>
        </div>
      </Card>)}
    </div>
    {!!pending.length && <Card className="p-4">
      <h3 className="font-bold text-sm">Waiting for approved feeds</h3>
      <p className={detail}>These sources are offline. Connect an approved catalogue through the Cloudflare MARKET_FEEDS secret.</p>
      <ul className="mt-3 space-y-2 text-sm">
        {pending.map(s=><li key={s.id}>
          <strong>{s.name}</strong> — {s.mode==='invalid'?'Check the feed configuration.':
            s.id==='konga'?'Needs a provider feed or permission to index public listings.':
            s.id==='shop_later'?'Confirm the official website and catalogue feed.':'Needs a provider feed.'}
          {s.id==='konga' && s.mode==='pending' && <> <a href="https://affiliate.konga.com/contact-us" target="_blank" rel="noopener noreferrer" className="underline">Contact Konga Affiliates</a></>}
        </li>)}
      </ul>
    </Card>}
    <div className="flex items-center justify-between flex-wrap gap-2">
      <h3 className="font-bold">Tracked listings</h3>
      <select aria-label="Filter tracked listings" className={inputCls+' !w-auto'} value={source} onChange={e=>{setSource(e.target.value);setPage(1);}}>
        <option value="">All websites</option>{data.sources.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
    </div>
    <Card className="divide-y divide-slate-200 dark:divide-slate-800">
      {!data.items.length && <p className={'p-4 '+detail}>No listing links tracked here yet.</p>}
      {data.items.map(item=><div key={item.id} className="p-4 flex items-center justify-between flex-wrap gap-2">
        <div className="min-w-0 flex-1 basis-48">
          <a href={item.url} target="_blank" rel="noopener noreferrer nofollow" className="font-bold text-sm break-words hover:underline">{item.title} <ArrowUpRight size={14} className="inline"/></a>
          <p className={detail}>{[item.provider,item.area,marketPrice(item.price),item.seen?'Last seen '+formatDate(item.seen):''].filter(Boolean).join(' · ')}</p>
        </div>
        <Badge tone={marketStatus(item)==='Live'?'green':'slate'}>{marketStatus(item)}</Badge>
        <Btn disabled={!!busy} onClick={()=>change(item.hidden?'restore':'hide',item.id)}>{item.hidden?'Restore':'Hide'}</Btn>
      </div>)}
    </Card>
    {(page>1||data.more)&&<div className="flex justify-between items-center text-sm"><Btn disabled={page===1} onClick={()=>setPage(page-1)}>Previous</Btn>Page {page}<Btn disabled={!data.more} onClick={()=>setPage(page+1)}>Next</Btn></div>}
  </section>;
}
