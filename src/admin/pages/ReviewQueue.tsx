import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, Copy, ListFilter, ListTree, Sparkles } from 'lucide-react';
import { fetchDiscoveryReviewQueue, resolveDiscoveryMatches, useAdminQuery, type DiscoveryBotSettingsRow } from '../api';
import { Btn, Card, EmptyState, ErrorNote, inputCls, SearchBox, Spinner, useConfirm, useToast } from '../ui';
import { friendlyError } from '../../lib/errors';
import ReviewCase, { taskName, reasonLabel, statuses } from './ReviewCase';

const pageSize = 15;
const dim = 'text-slate-500 dark:text-slate-400';
const groups = { all:'All cases', duplicates:'Possible duplicates', other:'Other reviews' } as const;
type Props = { settings: DiscoveryBotSettingsRow; refresh: number; dryRun?: boolean };

export default function ReviewQueue({ settings, refresh, dryRun }: Props) {
  const [status, setStatus] = useState('pending');
  const [group, setGroup] = useState<keyof typeof groups>('all');
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [selection, setSelection] = useState('');
  const [lastOnPage, setLastOnPage] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [checkResult, setCheckResult] = useState('');
  const [revision, setRevision] = useState(0);
  const confirm = useConfirm();
  const toast = useToast();
  const top = useRef<HTMLDivElement>(null);
  const locked = busy || resolving;
  const key = JSON.stringify([status,group,search,offset,revision,refresh]);
  const { data, error, loading } = useAdminQuery(async () => ({
    ...await fetchDiscoveryReviewQueue(status,group,search,offset,pageSize), key,
  }), {items:[], total:0, duplicates:0, offset:0, key:''}, [key]);
  const stale = key !== data.key || search !== input.trim();
  const counts = { all: data.total, duplicates:data.duplicates, other:data.total-data.duplicates };
  const count = counts[group];
  const idx = lastOnPage ? Math.max(0,data.items.length-1) : Math.max(0,data.items.findIndex(row => row.id === selection));
  const item = data.items[idx];
  const current = data.offset + idx;
  const reset = () => { setOffset(0); setSelection(''); setLastOnPage(false); };
  useEffect(() => {
    if (input.trim() === search) return;
    const t = setTimeout(() => { setSearch(input.trim()); reset(); }, 280);
    return () => clearTimeout(t);
  },[input,search]);
  const scrollBack = () => {
    if (top.current && top.current.getBoundingClientRect().top < 0) top.current.scrollIntoView({block:'start'});
  };
  const choose = (i: number, previousCase = false) => {
    if (i < 0 || i >= count || locked) return;
    setLastOnPage(previousCase && i < data.offset);
    if (i < data.offset || i >= data.offset+data.items.length) {
      setOffset(Math.floor(i/pageSize)*pageSize);
      setSelection('');
    } else setSelection(data.items[i-data.offset].id);
    scrollBack();
  };
  const runChecks = async () => {
    const res = await confirm({
      title: 'Merge matching listings within 100 m?',
      message: 'Check eligible pending cases across the entire queue. The bot merges listings with the same name and business type up to 100 metres apart. Conflicting branches, addresses or contact details stay under review. The live listing keeps its details and both source records.',
      checkbox: { label: 'Also publish clear branches as separate listings' },
      confirmLabel: 'Run automatic checks',
    });
    if (!res.ok) return;
    setCheckResult('');
    setResolving(true);
    try {
      const result = await resolveDiscoveryMatches(res.checked);
      setCheckResult(`Checked ${result.checked} eligible matches. Merged ${result.merged} duplicates within 100 m.` +
        (res.checked ? ` Published ${result.branches} branches.` : ''));
      setRevision(r => r+1);
    } catch (err) {
      toast.error(friendlyError(err,'Could not check pending matches.'));
    } finally { setResolving(false); }
  };
  const canRun = settings.autoPublishEnabled && !settings.globalPaused && !settings.discoveryPaused && !dryRun;
  const cardList = data.items.map((row,i) => {
    const business = row.candidate || row.business;
    const duplicate = row.reviewReason === 'possible_duplicate';
    return <button key={row.id} type="button" aria-current={i === idx ? 'true' : undefined} disabled={locked}
      onClick={() => choose(data.offset+i)} className={'w-full text-left px-3 py-3.5 border-l-[3px] transition ' +
        (i === idx ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/50' :
          'border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/70')}>
      <span className={'text-[11px] font-semibold flex items-center gap-1.5 ' +
        (duplicate ? 'text-amber-800 dark:text-amber-300' : dim)}>
        {duplicate ? <Copy size={12}/> : <ListFilter size={12}/>}
        {status === 'all' ? statuses[row.reviewStatus] : reasonLabel(row)}
      </span>
      <span className="block font-bold text-sm leading-snug mt-1.5 [overflow-wrap:anywhere]">{taskName(row)}</span>
      <span className={'block text-xs mt-1 ' + dim}>{[business?.state,business?.category].filter(Boolean).join(' · ')}</span>
    </button>;
  });
  const pager = <div className="flex items-center justify-between p-2 border-t border-slate-200 dark:border-slate-700">
    <Btn aria-label="Previous page" size="xs" variant="ghost" disabled={locked || data.offset===0}
      onClick={() => choose(Math.max(0,data.offset-pageSize))}><ChevronLeft size={16}/></Btn>
    <span className={'text-xs tabular-nums '+dim}>{data.offset+1}–{data.offset+data.items.length} of {count}</span>
    <Btn aria-label="Next page" size="xs" variant="ghost" disabled={locked || data.offset+data.items.length>=count}
      onClick={() => choose(data.offset+data.items.length)}><ChevronRight size={16}/></Btn>
  </div>;
  return <div className="space-y-3 min-w-0 text-slate-900 dark:text-slate-100">
    <div className="flex flex-wrap items-center gap-2">
      <SearchBox value={input} onChange={v => { if (!locked) setInput(v); }} placeholder="Name or location" className="flex-1 min-w-[9rem]" />
      <select aria-label="Review status" className={inputCls + ' !w-auto'} disabled={locked} value={status}
        onChange={e => {setStatus(e.target.value); reset();}}>
        {Object.entries(statuses).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      {status === 'pending' && <Btn disabled={locked || !canRun} onClick={runChecks} loading={resolving}
        title={!canRun ? 'Enable live discovery and automatic publishing first' : 'Run automatic checks across all pending duplicates'}
        icon={<Sparkles size={14}/>} className="min-h-9 !hidden sm:!inline-flex">Resolve clear matches</Btn>}
    </div>
    <div role="group" aria-label="Review type" className="flex flex-wrap gap-1.5">
      {(Object.keys(groups) as Array<keyof typeof groups>).map(id =>
        <button key={id} type="button" disabled={locked} aria-label={groups[id]} aria-pressed={group===id} onClick={() => {setGroup(id); reset();}}
          className={'flex items-center gap-2 rounded-full px-3 py-2 text-xs font-bold ' + (group===id ?
            'bg-emerald-800 text-white dark:bg-emerald-400 dark:text-emerald-950' :
            'bg-slate-200/70 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700')}>
          <span className="hidden sm:inline">{groups[id]}</span><span className="sm:hidden">{{all:'All',duplicates:'Duplicates',other:'Other'}[id]}</span><span className="tabular-nums opacity-80">{!data.key ? '…' : counts[id]}</span>
        </button>)}
    </div>
    {checkResult && <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">{checkResult}</p>}
    {error ? <ErrorNote>{error} <button type="button" className="underline" onClick={() => setRevision(r=>r+1)}>Try again</button></ErrorNote>
      : stale || loading ? <Spinner label="Loading reviews…" /> : !item ? (
        <Card><EmptyState icon={<CheckCircle2 size={24}/>} title={search ? 'No matching cases' : 'No cases in this view'}
          hint={search ? 'Try a shorter name or a different location.' : 'Choose another review type or status to see more.'} /></Card>
      ) : <div className="grid min-w-0 grid-cols-1 xl:grid-cols-[minmax(13rem,24%)_minmax(0,1fr)] gap-4" ref={top} style={{scrollMarginTop:'5rem'}}>
        <div className="hidden xl:block min-w-0">
          <Card className="overflow-hidden">
            <div className="text-xs font-bold p-3 border-b border-slate-200 dark:border-slate-700 flex items-center gap-2"><ListTree size={15}/>Review list</div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 overflow-y-auto max-h-[65vh]">{cardList}</div>
            {pager}
          </Card>
        </div>
        <Card className="min-w-0 overflow-hidden self-start">
          <div className="flex items-center gap-2 justify-between border-b border-slate-200 dark:border-slate-700 px-3 sm:px-5 py-2.5">
            <span className="hidden xl:inline text-xs font-semibold">{reasonLabel(item)}</span>
            <select className={inputCls + ' xl:hidden min-w-0 flex-1 !text-xs'} aria-label="Choose a case on this page" disabled={locked}
              value={idx} onChange={e => choose(data.offset+Number(e.target.value))}>
              {data.items.map((row,i) => <option key={row.id} value={i}>{data.offset+i+1}. {taskName(row)} · {row.candidate?.state || row.business?.state}</option>)}
            </select>
            <div className="flex items-center gap-1.5">
              <span aria-live="polite" className={'text-xs whitespace-nowrap tabular-nums mr-1 ' + dim}>{current+1} of {count}</span>
              <Btn size="xs" aria-label="Previous case" disabled={locked || current===0} onClick={() => choose(current-1,true)} className="!p-1.5"><ChevronLeft size={16}/></Btn>
              <Btn size="xs" aria-label="Next case" disabled={locked || current+1>=count} onClick={() => choose(current+1)} className="!p-1.5"><ChevronRight size={16}/></Btn>
            </div>
          </div>
          <ReviewCase key={item.id} item={item} busy={locked} setBusy={setBusy}
            onSaved={action => {
              setLastOnPage(false);
              if (action === 'edit_candidate' && status === 'pending' && item.reviewReason === 'possible_duplicate') {
                setStatus('in_review');setOffset(0);setSelection(item.id);
              } else if (status !== 'all' && action !== 'edit_candidate') {
                setSelection(data.items[idx+1]?.id || data.items[idx-1]?.id || '');
              }
              setRevision(r => r+1);
              scrollBack();
            }} />
          <div className="xl:hidden">{count > pageSize && pager}</div>
        </Card>
      </div>}
    {status === 'pending' && <Btn className="sm:!hidden w-full min-h-10" onClick={runChecks} disabled={locked || !canRun}
      loading={resolving} icon={<Sparkles size={14}/>}>Resolve clear matches</Btn>}
  </div>;
}
