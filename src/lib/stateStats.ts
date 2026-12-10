import { CATEGORIES } from '../data/nigeriaData';
import type { Business } from '../types';
import { resolveState } from './places';

export interface StateSummary {
  count: number;
  verified: number;
  /** Categories that actually have listings in the state, largest first. */
  categories: Array<{ key: string; label: string; count: number }>;
}

const LABELS = new Map(CATEGORIES.map((c) => [c.key.toLowerCase(), c.label]));

/** Real figures per state, from the directory as loaded. A state with no listings simply has no entry. */
export function summariseByState(businesses: readonly Business[]): Map<string, StateSummary> {
  const byState = new Map<string, { count: number; verified: number; cats: Map<string, number> }>();
  for (const b of businesses) {
    const state = resolveState(b.state);
    if (!state) continue;
    const entry = byState.get(state.key) ?? { count: 0, verified: 0, cats: new Map<string, number>() };
    entry.count += 1;
    if (b.isVerified) entry.verified += 1;
    const cat = b.category?.trim();
    if (cat) entry.cats.set(cat, (entry.cats.get(cat) ?? 0) + 1);
    byState.set(state.key, entry);
  }

  const out = new Map<string, StateSummary>();
  for (const [key, e] of byState) {
    out.set(key, {
      count: e.count,
      verified: e.verified,
      categories: [...e.cats]
        .map(([k, count]) => ({ key: k, label: LABELS.get(k.toLowerCase()) ?? k, count }))
        .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    });
  }
  return out;
}

/** The slice of a summary the map needs. */
export function toMapStats(summaries: ReadonlyMap<string, StateSummary>): Map<string, { count: number; verified: number }> {
  return new Map([...summaries].map(([k, s]) => [k, { count: s.count, verified: s.verified }]));
}
