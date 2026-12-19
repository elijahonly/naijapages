import React, { useState } from 'react';
import { CheckCircle2, GitBranch, Merge, Pencil, X } from 'lucide-react';
import { decideDiscoveryReviewItem, type DiscoveryReviewQueueRow as Task } from '../api';
import { Badge, Btn, Field, formatDate, inputCls, useConfirm, useToast } from '../ui';
import { friendlyError } from '../../lib/errors';
import { ListingComparison, ListingLinks, OutsideLink } from './ListingComparison';
import { distanceLabel, matchLocation } from './reviewFields';

export const statuses: Record<string,string> = {
  pending: 'Needs review', in_review: 'In review', approved: 'Approved', merged: 'Merged',
  rejected: 'Rejected', dismissed: 'Dismissed', all: 'All statuses',
};
const reasons: Record<string,string> = {
  possible_duplicate: 'Possible duplicate', first_publication: 'New listing',
  suspected_closure: 'Possible closure', suspected_relocation: 'Possible move',
  manual_escalation: 'Verification alert', low_confidence: 'Missing evidence',
  conflicting_data: 'Conflicting details',
};
export const reasonLabel = (item: Task) => reasons[item.reviewReason] || 'Check listing';
export const taskName = (item: Task) => item.candidate?.name || item.business?.name || 'Listing unavailable';
const dim = 'text-slate-500 dark:text-slate-400';
const plain = (value: string) => value.replaceAll('_',' ');
const fields = { name: 'Business name', category: 'Category', state: 'State', lga: 'LGA', address: 'Street address', phone: 'Phone', website: 'Website', email: 'Email' };
type Action = Parameters<typeof decideDiscoveryReviewItem>[1]['action'];
const labels: Record<Action,string> = {
  approve_publish: 'Publish as new', keep_separate_branch: 'Publish as branch', merge_duplicate: 'Merge duplicate',
  request_verification: 'Move to review', dismiss_alert: 'Dismiss alert', edit_candidate: 'Save changes',
  confirm_closure: 'Confirm closure', confirm_relocation: 'Confirm move', restore_archived: 'Restore listing', reject: 'Reject listing',
};

function SourceDetails({item}: {item: Task}) {
  const candidate = item.candidate;
  return <details className="border-t border-slate-200 dark:border-slate-700 pt-3 text-xs">
    <summary className="cursor-pointer font-semibold py-1">Sources and review history</summary>
    <div className={'mt-3 space-y-2 [overflow-wrap:anywhere] ' + dim}>
      <p>Added {formatDate(item.createdAt)}</p>
      {candidate && <p>Listing confidence {Number((item.confidenceScore*100).toFixed(1))}% · {candidate.corroboratingSourceCount} supporting {candidate.corroboratingSourceCount === 1 ? 'source' : 'sources'}.
        This score measures listing quality. It cannot tell you whether two branches are the same.</p>}
      {item.adminDecision && <p>Last decision · {labels[item.adminDecision as Action] || plain(item.adminDecision)}</p>}
      {item.adminNote && <p>{item.adminNote}</p>}
      {item.evidence.map(ev => <div key={ev.id} className="flex flex-wrap gap-1.5 items-center">
        <span className="font-semibold">{ev.source_id === 'openstreetmap_overpass' ? 'OpenStreetMap' : plain(ev.source_id)}</span>
        <span>{plain(ev.field_name || ev.evidence_type)} · {ev.evidence_value || ev.notes || 'No value recorded'}</span>
        <OutsideLink href={ev.source_url}>Source</OutsideLink>
      </div>)}
      {candidate?.attributionText && <p>{candidate.attributionText}</p>}
    </div>
  </details>;
}

type Props = { item: Task; busy: boolean; setBusy: (busy: boolean) => void; onSaved: (action: Action) => void };

export default function ReviewCase({ item, busy, setBusy, onSaved }: Props) {
  const toast = useToast();
  const confirm = useConfirm();
  const [selectedId, setSelectedId] = useState('');
  const [draft, setDraft] = useState<Record<string,string> | null>(null);
  const candidate = item.candidate;
  const listing = candidate || item.business;
  const open = ['pending','in_review'].includes(item.reviewStatus);
  const duplicate = item.reviewReason === 'possible_duplicate';
  const alert = !!item.businessId || item.reviewReason === 'manual_escalation';
  const matches = item.duplicateCandidates;
  const match = matches.find(m => m.candidateId === selectedId) || matches[0];
  const multiple = matches.length > 1;
  const canMerge = duplicate && !!match?.canMerge && !!match.published && !!match.listing && !!match.candidateId;
  const isLive = candidate?.lifecycleStatus === 'published';
  const name = taskName(item);
  const edit = () => {
    if (!candidate) return;
    setDraft(Object.fromEntries(Object.keys(fields).map(k => [k,candidate[k as keyof typeof fields] || ''])));
  };

  async function decide(action: Action) {
    if (busy || (action === 'merge_duplicate' && !canMerge)) return;
    let note: string | undefined;
    const publish = action === 'approve_publish' || action === 'keep_separate_branch';
    const explanations: Partial<Record<Action,string>> = {
      merge_duplicate: match && `Keep “${match.targetName}” (${matchLocation(match)}) as the only public listing. The new record will link to it. The existing details and both sources will be preserved.`,
      keep_separate_branch: `Publish “${draft?.name || name}” as a separate branch. This marks it as distinct from every open match for this case.`,
      approve_publish: `Publish “${draft?.name || name}” as a separate business. Existing listings will stay unchanged.`,
      reject: `Reject “${name}” and keep it out of the directory?`,
      confirm_closure: `Archive “${name}” and remove it from public search?`,
      confirm_relocation: `Confirm the current address for “${draft?.name || name}” and publish the listing?`,
      restore_archived: `Return “${name}” to the public directory?`,
    };
    if (explanations[action]) {
      const result = await confirm({
        title: labels[action] + '?', confirmLabel: labels[action],
        message: explanations[action],
        tone: ['reject','confirm_closure'].includes(action) ? 'danger' : 'primary',
        reason: { label: 'Note for other reviewers (optional)', placeholder: 'What helped you decide?' },
      });
      if (!result.ok) return;
      note = result.reason || undefined;
    }
    setBusy(true);
    try {
      await decideDiscoveryReviewItem(item.id, {
        action, note, targetId: action === 'merge_duplicate' ? match.candidateId : undefined,
        edits: draft && (publish || action === 'edit_candidate' || action === 'confirm_relocation') ? draft : undefined,
      });
      setDraft(null);
      toast.success(action === 'request_verification' ? 'Moved to In review.' :
        action === 'merge_duplicate' ? 'Merged into the selected listing.' :
        publish ? 'Listing published.' : 'Review saved.');
      onSaved(action);
    } catch (err) {
      toast.error(friendlyError(err, 'Could not save your decision. Refresh the queue and try again.'));
    } finally { setBusy(false); }
  }

  const actionButton = (action: Action) => <Btn disabled={busy} onClick={() => decide(action)}
    variant={action === 'confirm_closure' ? 'danger' : action === 'approve_publish' && !duplicate ? 'primary' : 'outline'}>
    {labels[action]}
  </Btn>;

  return <article className="min-w-0 space-y-4 p-4 sm:p-5 text-slate-900 dark:text-slate-100 [overflow-wrap:anywhere]" aria-label={'Review ' + name}>
    <header className="flex items-center justify-between gap-2 flex-wrap">
      <h2 className="text-lg font-extrabold leading-snug">{duplicate ? open ? 'Is this the same place?' : 'Listing comparison' : name}</h2>
      <Badge tone={open ? 'amber' : 'slate'}>{statuses[item.reviewStatus]}</Badge>
    </header>
    {item.signalDetail && <p className="text-sm rounded-xl p-3 bg-amber-50 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">{item.signalDetail}</p>}
    {multiple && <label className="block text-xs font-semibold">Compare with one of {matches.length} matches
      <select className={inputCls + ' mt-1.5'} value={matches.indexOf(match)} disabled={busy}
        onChange={e => setSelectedId(matches[Number(e.target.value)].candidateId || '')}>
        {matches.map((m,i) => <option key={m.candidateId || i} value={i}>
          {i+1}. {m.targetName} · {matchLocation(m)} · {distanceLabel(m.distanceMeters)} · {m.published ? 'Live' : 'Not live'}
        </option>)}
      </select>
    </label>}
    {candidate && !duplicate && match?.listing && <p className={'text-sm ' + dim}>{name} · {reasonLabel(item)}</p>}
    {candidate && match?.listing ? <>
      <ListingComparison key={match.candidateId} candidate={candidate} match={match} />
      {open && duplicate && !canMerge && <p className={'text-xs ' + dim}>
        {match.resolution === 'confirmed_distinct_branch' || match.classification === 'distinct_branch'
          ? 'Already identified as a separate branch. Merging is disabled.'
          : !match.published ? 'This match is not public. Only live listings can receive a merge.' : 'This match has already been reviewed.'}
      </p>}
      {open && multiple && <p className={'text-xs ' + dim}>Check each match before publishing separately. A merge applies only to the selected listing.</p>}
    </> : listing && <div className="space-y-3">
      {duplicate && <p className="text-sm font-medium text-amber-800 dark:text-amber-300">
        {match?.targetName ? `The match “${match.targetName}” is unavailable.` : 'There is no current match.'} Merging is disabled.
      </p>}
      {!duplicate && !item.signalDetail && <p className={'text-sm ' + dim}>{reasonLabel(item)} · Check the details below.</p>}
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 dark:bg-slate-800/60 p-4 rounded-xl">
        {Object.entries(fields).map(([key,label]) => {
          const value = listing[key as keyof typeof fields];
          return value ? <div key={key}><dt className={'text-xs ' + dim}>{label}</dt><dd className="text-sm font-semibold">{value}</dd></div> : null;
        })}
      </dl>
      <ListingLinks listing={listing} live={!!item.businessId || isLive}/>
    </div>}
    {draft && <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-slate-200 dark:border-slate-700 p-3">
      <p className="sm:col-span-2 text-sm font-semibold">Edit listing details</p>
      {duplicate && <p className={'sm:col-span-2 text-xs ' + dim}>Save or cancel your edits before merging. Saving a pending duplicate moves it to In review.</p>}
      {Object.entries(fields).map(([key,label]) => <Field key={key} label={label} htmlFor={'edit-'+key}>
        <input id={'edit-'+key} disabled={busy} value={draft[key]} className={inputCls}
          onChange={e => setDraft({...draft,[key]:e.target.value})} />
      </Field>)}
      <div className="sm:col-span-2 flex gap-2 justify-end">
        <Btn disabled={busy} icon={<X size={14}/>} variant="ghost" onClick={() => setDraft(null)}>Cancel edit</Btn>
        {actionButton('edit_candidate')}
      </div>
    </div>}

    {open && <section className="space-y-3">
      {alert ? <div className="space-y-3">
        <p className={'text-sm ' + dim}>Move this alert to In review to investigate, or dismiss it if the listing is correct. Neither action changes the public listing.</p>
        <div className="flex flex-wrap gap-2">
          {item.reviewStatus === 'pending' && actionButton('request_verification')}
          {actionButton('dismiss_alert')}
        </div>
      </div> : candidate && <>
        {duplicate ? <>
          <h3 className="text-sm font-bold">What should happen?</h3>
          <div className="grid sm:grid-cols-3 gap-2">
            {([
              ['merge_duplicate', Merge, 'Same place', 'Keep the existing listing.'],
              ['keep_separate_branch', GitBranch, 'Another branch', 'Publish this location separately.'],
              ['approve_publish', CheckCircle2, 'Different business', 'Publish a new business.'],
            ] as const).map(([action, Icon, title, description]) => (
              <button type="button" key={action} onClick={() => decide(action)}
                disabled={busy || (action === 'merge_duplicate' && (!canMerge || !!draft))}
                className="group text-left grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 items-center rounded-xl p-3 border border-slate-300 dark:border-slate-700 hover:border-emerald-500 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 disabled:opacity-50 disabled:cursor-not-allowed transition">
                <Icon size={16} aria-hidden className="text-emerald-700 dark:text-emerald-400" />
                <span className="font-bold text-sm">{title}</span>
                <span className={'col-span-2 text-xs ' + dim}>{description}</span>
                <span className="col-span-2 text-xs font-bold text-emerald-700 dark:text-emerald-300 mt-1 group-hover:underline">{labels[action]} →</span>
              </button>
            ))}
          </div>
        </> : <div className="flex flex-wrap gap-2">
          {!isLive && candidate.lifecycleStatus !== 'archived' && actionButton('approve_publish')}
          {matches.length > 0 && !isLive && actionButton('keep_separate_branch')}
          {item.reviewReason === 'suspected_relocation' && actionButton('confirm_relocation')}
          {item.reviewReason === 'suspected_closure' && actionButton('confirm_closure')}
        </div>}
        <div className="flex flex-wrap gap-2 items-center">
          {item.reviewStatus === 'pending' && !draft && <Btn disabled={busy} onClick={() => decide('request_verification')}>Unsure? Move to review</Btn>}
          {!draft && <Btn disabled={busy} icon={<Pencil size={13}/>} variant="ghost" onClick={edit}>Edit details</Btn>}
          {!draft && !isLive && <Btn disabled={busy} variant="ghost" className="ml-auto" onClick={() => decide('reject')}>Reject</Btn>}
        </div>
      </>}
    </section>}
    {candidate?.lifecycleStatus === 'archived' && actionButton('restore_archived')}
    {!open && item.adminDecision && <p className="text-sm font-medium">{statuses[item.reviewStatus]} · {labels[item.adminDecision as Action] || plain(item.adminDecision)}</p>}
    <SourceDetails item={item} />
  </article>;
}
