export interface MarketLink {
  id:string;
  source:string;
  provider:string;
  title:string;
  url:string;
  area:string|null;
  category:string;
  seen:number;
  price:number|null;
  hidden:number;
  status:'queued'|'live'|'ended'|'missing';
}
export interface MarketPage { items:MarketLink[]; more:boolean }

export function marketStatus(item:MarketLink) {
  if(item.hidden) return 'Hidden';
  if(item.status==='ended') return 'Ended';
  if(item.status==='queued') return 'Awaiting check';
  if(item.seen < Date.now()-72*3600000) return 'Stale';
  return item.status==='missing'?'Rechecking':'Live';
}

export const marketPrice=(price:number|null)=>price?'₦'+price.toLocaleString('en-NG'):'See price on site';
