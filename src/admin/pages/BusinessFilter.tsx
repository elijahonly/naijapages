import React, { useEffect, useRef, useState } from 'react';
import { ListFilter } from 'lucide-react';
import { hideNonBusinesses, previewNonBusinesses, type FilterMatch } from '../api';
import { Btn, useConfirm } from '../ui';
import { friendlyError } from '../../lib/errors';

export default function BusinessFilter({ paused, onSaved }: { paused: boolean; onSaved: () => void }) {
  const [matches, setMatches] = useState<FilterMatch[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const active = useRef(true);
  const confirm = useConfirm();
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);

  const chosen = matches.filter(m => selected.has(m.id));
  const live = chosen.filter(m => m.live).length;
  const groups = [...new Set(matches.map(m => m.reason))];
  const toggle = (items: FilterMatch[], checked: boolean) => {
    const next = new Set(selected);
    for (const item of items) checked ? next.add(item.id) : next.delete(item.id);
    setSelected(next);
  };

  async function preview() {
    setBusy(true);
    setMatches([]);
    setSelected(new Set());
    const found: FilterMatch[] = [];
    let count = 0;
    let cursor: number | null = 0;
    try {
      while (cursor !== null && active.current) {
        setMessage(`Checking listings… ${count} checked so far.`);
        const page = await previewNonBusinesses(cursor);
        found.push(...page.items);
        count += page.checked;
        cursor = page.next;
      }
      setMatches(found);
      setMessage(`Checked ${count} bot listings. Found ${found.length} possible non-businesses. No changes made.`);
    } catch (err) {
      setMessage(friendlyError(err, 'Could not finish checking listings. Please try again.'));
    } finally { setBusy(false); }
  }

  async function apply() {
    const { ok } = await confirm({
      title: `Hide ${chosen.length} selected listings?`,
      message: `This hides ${live} from the directory and rejects ${chosen.length-live} unpublished candidates. Their records and history will be kept. Listings that changed since the preview will be skipped.`,
      confirmLabel: 'Hide listings',
    });
    if (!ok) return;
    setBusy(true);
    let hidden = 0;
    try {
      for (let i = 0; i < chosen.length && active.current; i += 100) {
        setMessage(`Hiding selected listings… ${hidden} hidden so far.`);
        const result = await hideNonBusinesses(chosen.slice(i, i+100));
        hidden += result.hidden;
      }
      setMessage(`Hidden ${hidden} of ${chosen.length} selected listings. ${chosen.length-hidden} skipped. See History for details.`);
    } catch (err) {
      setMessage(`Confirmed ${hidden} hidden. ${friendlyError(err, 'Check the listings again before continuing.')}`);
    } finally {
      setBusy(false);
      setMatches([]);
      setSelected(new Set());
      onSaved();
    }
  }

  return <section aria-label="Business filter" className="pb-5 mb-6 border-b border-slate-200 dark:border-slate-800 space-y-3 text-xs">
    <div className="flex flex-wrap gap-3 items-center justify-between">
      <h2 className="text-sm font-extrabold flex items-center gap-2"><ListFilter size={16} className="text-emerald-600"/>Business filter</h2>
      <Btn onClick={preview} loading={busy}>Check existing listings</Btn>
    </div>
    <p className="text-slate-600 dark:text-slate-300">The bot screens new listings before scoring them. Check older map imports for roads, private homes and other non-businesses. Owner submissions and human reviews are protected.</p>
    <p role="status" className="font-semibold">{message}</p>
    {matches.length > 0 && <>
      <p>Expand each group to check names. Select only the listings you want to hide.</p>
      {groups.map(key => {
        const items = matches.filter(m => m.reason === key);
        const count = items.filter(m => selected.has(m.id)).length;
        return <details key={key} className="border rounded-lg border-slate-200 dark:border-slate-700">
          <summary className="p-3 font-semibold cursor-pointer">{items[0].label} ({items.length}) · {count} selected</summary>
          <label className="flex items-center gap-2 p-3 font-semibold bg-slate-50 dark:bg-slate-800">
            <input type="checkbox" disabled={busy} checked={count===items.length} ref={el => { if (el) el.indeterminate = count > 0 && count < items.length; }}
              onChange={e => toggle(items,e.target.checked)}/> Select all in this group
          </label>
          <div className="max-h-64 overflow-auto divide-y divide-slate-100 dark:divide-slate-800">
            {items.map(m => <label key={m.id} className="flex items-center gap-2 px-3 py-2 cursor-pointer">
              <input type="checkbox" disabled={busy} checked={selected.has(m.id)} onChange={e => toggle([m],e.target.checked)}/>
              <span className="flex-1 min-w-0 [overflow-wrap:anywhere]"><strong>{m.name}</strong>
                <span className="block text-slate-500 dark:text-slate-400">{[m.state,m.subcategory?.replace(/_/g,' ')].filter(Boolean).join(' · ')}</span>
              </span>
              <span>{m.live ? 'Live' : 'In queue'}</span>
            </label>)}
          </div>
        </details>;
      })}
      <div className="flex gap-3 items-center flex-wrap">
        <Btn variant="danger" disabled={!chosen.length || busy || paused} onClick={apply}>Hide selected ({chosen.length})</Btn>
        {paused ? 'Preview only while discovery is paused or in dry run.' : `${live} live · ${chosen.length-live} in queue`}
      </div>
    </>}
  </section>;
}
