import { STATES_DATA } from '../data/nigeriaData';
import type { StateInfo } from '../types';
import { fold } from './text';

/** Alternative names members actually type for a state (kept in step with `matchesStateAlias` in services/directory.ts). */
const STATE_ALIASES: Record<string, string> = {
  abuja: 'fct',
  'f.c.t': 'fct',
  'f.c.t.': 'fct',
  'fct abuja': 'fct',
  'abuja fct': 'fct',
  'federal capital territory': 'fct',
  'port harcourt': 'rivers',
  ibadan: 'oyo',
};

const BY_KEY = new Map(STATES_DATA.map((s) => [s.key, s]));
const BY_FOLDED_NAME = new Map(STATES_DATA.map((s) => [fold(s.name), s]));

export const STATE_COUNT = STATES_DATA.length;

export function getStateByKey(key: string): StateInfo | undefined {
  return BY_KEY.get(key.toLowerCase());
}

/**
 * Resolves anything a person or a listing might call a state ("Lagos", "lagos state", "Akwa-Ibom", "abuja",
 * "FCT", "akwa-ibom") to the canonical state. Returns undefined when it is not a state.
 */
export function resolveState(input: string | null | undefined): StateInfo | undefined {
  const folded = fold(input).replace(/\s+state$/, '');
  if (!folded) return undefined;
  const alias = STATE_ALIASES[folded];
  if (alias) return BY_KEY.get(alias);
  return BY_FOLDED_NAME.get(folded) ?? BY_KEY.get(folded.replace(/\s+/g, '-'));
}

/** Listing counts per canonical state key, tolerant of aliases such as "Abuja" or "Port Harcourt". */
export function countByStateKey(businesses: ReadonlyArray<{ state: string }>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const b of businesses) {
    const s = resolveState(b.state);
    if (s) counts.set(s.key, (counts.get(s.key) ?? 0) + 1);
  }
  return counts;
}

/** LGA names that exist in exactly one state; ambiguous names (e.g. "Bassa") are excluded so we never guess wrong. */
const UNIQUE_LGAS: Map<string, { state: StateInfo; lga: string }> = (() => {
  const seen = new Map<string, { state: StateInfo; lga: string } | null>();
  for (const state of STATES_DATA) {
    for (const lga of state.lgas) {
      const k = fold(lga);
      seen.set(k, seen.has(k) ? null : { state, lga });
    }
  }
  const out = new Map<string, { state: StateInfo; lga: string }>();
  for (const [k, v] of seen) if (v) out.set(k, v);
  return out;
})();

export function resolveUniqueLga(input: string): { state: StateInfo; lga: string } | undefined {
  return UNIQUE_LGAS.get(fold(input));
}

/** The state whose capital this is ("ikeja" is a Lagos LGA, "umuahia" is Abia's capital), when unambiguous. */
export function resolveCapital(input: string): StateInfo | undefined {
  const folded = fold(input);
  const matches = STATES_DATA.filter((s) => fold(s.capital) === folded);
  return matches.length === 1 ? matches[0] : undefined;
}
