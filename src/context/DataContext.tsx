/**
 * Public site data loaded from Cloudflare D1 (`/api/v1/directory/bootstrap`):
 * approved member businesses, active marketplace ads, admin moderation overrides, and site settings.
 *
 * If the backend API is temporarily unreachable, the context exposes `error` + `refresh()`
 * instead of crashing.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { DEFAULT_SETTINGS } from '../lib/config';
import { DATA_REFRESH_EVENT } from '../lib/apiClient';
import { logError } from '../lib/errors';
import { INITIAL_BUSINESSES } from '../data/nigeriaData';
import { INITIAL_MARKETPLACE_ITEMS } from '../data/marketplaceData';
import {
  fetchDirectoryBootstrap,
  fetchStaticVerifiedBusinesses,
  mergeCommunityAndSeedAds,
  mergeCommunityAndSeedBusinesses,
  triggerVerifiedCatalogSyncStep,
} from '../services/directory';
import { Business, ListingOverride, MarketplaceItem, SiteSettings } from '../types';

interface DataContextType {
  businesses: Business[];
  marketplaceItems: MarketplaceItem[];
  settings: SiteSettings;
  communityBusinessCount: number;
  communityAdCount: number;
  /** True once the first D1 API response has arrived. */
  ready: boolean;
  /** Set when directory data could not be loaded from Cloudflare D1. */
  error: string | null;
  refresh: () => Promise<void>;
}

const DataContext = createContext<DataContextType | undefined>(undefined);

let syncLoopRunning = false;

async function drainPendingD1SeedSync(remainingEstimate: number): Promise<void> {
  if (syncLoopRunning) return;
  syncLoopRunning = true;
  try {
    const maxSteps = Math.min(30, Math.max(2, remainingEstimate + 4));
    for (let i = 0; i < maxSteps; i += 1) {
      const res = await triggerVerifiedCatalogSyncStep();
      if (res.synced || res.remainingChunks <= 0) {
        break;
      }
      await new Promise((r) => setTimeout(r, 120));
    }
  } catch {
    // Non-fatal: the Worker cron or next visit will finish any remaining chunks.
  } finally {
    syncLoopRunning = false;
  }
}

export const DataProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [communityBusinesses, setCommunityBusinesses] = useState<Business[]>([]);
  const [staticVerifiedBusinesses, setStaticVerifiedBusinesses] = useState<Business[]>([]);
  const [removedBusinessIds, setRemovedBusinessIds] = useState<string[]>([]);
  const [communityAds, setCommunityAds] = useState<MarketplaceItem[]>([]);
  const [overrides, setOverrides] = useState<ListingOverride[]>([]);
  const [settings, setSettings] = useState<SiteSettings>({ ...DEFAULT_SETTINGS });
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  const loadBootstrap = useCallback(async (signal?: AbortSignal) => {
    try {
      const [bootstrapResult, staticResult] = await Promise.allSettled([
        fetchDirectoryBootstrap(signal),
        fetchStaticVerifiedBusinesses(signal),
      ]);
      if (signal?.aborted) return;

      if (staticResult.status === 'fulfilled' && staticResult.value.length > 0) {
        setStaticVerifiedBusinesses(staticResult.value);
      }

      if (bootstrapResult.status === 'fulfilled') {
        const data = bootstrapResult.value;
        setCommunityBusinesses(Array.isArray(data.businesses) ? data.businesses : []);
        setRemovedBusinessIds(Array.isArray(data.removedBusinessIds) ? data.removedBusinessIds : []);
        setCommunityAds(Array.isArray(data.marketplaceItems) ? data.marketplaceItems : []);
        setOverrides(Array.isArray(data.overrides) ? data.overrides : []);
        setSettings(data.settings ? { ...DEFAULT_SETTINGS, ...data.settings } : { ...DEFAULT_SETTINGS });
        setError(null);

        if (data.verifiedCatalog && data.verifiedCatalog.available && !data.verifiedCatalog.synced) {
          void drainPendingD1SeedSync(data.verifiedCatalog.remainingChunks);
        }
      } else {
        const err = bootstrapResult.reason;
        if ((err as { name?: string })?.name === 'AbortError') return;
        logError('load bootstrap', err);
        setError('Directory listings could not be loaded right now.');
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      logError('load bootstrap', err);
      setError('Directory listings could not be loaded right now.');
    } finally {
      if (!signal?.aborted) setReady(true);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadBootstrap(controller.signal);

    const onRefresh = () => {
      void loadBootstrap();
    };
    window.addEventListener(DATA_REFRESH_EVENT, onRefresh);

    return () => {
      controller.abort();
      window.removeEventListener(DATA_REFRESH_EVENT, onRefresh);
    };
  }, [loadBootstrap]);

  const combinedDirectoryBusinesses = useMemo(() => {
    if (staticVerifiedBusinesses.length === 0) return communityBusinesses;
    const liveIds = new Set(communityBusinesses.map((b) => b.id));
    const removedSet = removedBusinessIds.length > 0 ? new Set(removedBusinessIds) : null;
    const extraStatic = staticVerifiedBusinesses.filter(
      (b) => !liveIds.has(b.id) && (!removedSet || !removedSet.has(b.id)),
    );
    return [...communityBusinesses, ...extraStatic];
  }, [communityBusinesses, staticVerifiedBusinesses, removedBusinessIds]);

  const businesses = useMemo(
    () => mergeCommunityAndSeedBusinesses(combinedDirectoryBusinesses, overrides, INITIAL_BUSINESSES),
    [combinedDirectoryBusinesses, overrides],
  );

  const marketplaceItems = useMemo(
    () => mergeCommunityAndSeedAds(communityAds, combinedDirectoryBusinesses, overrides, INITIAL_MARKETPLACE_ITEMS),
    [communityAds, combinedDirectoryBusinesses, overrides],
  );

  const refresh = useCallback(async () => {
    await loadBootstrap();
  }, [loadBootstrap]);

  const value = useMemo<DataContextType>(
    () => ({
      businesses,
      marketplaceItems,
      settings,
      communityBusinessCount: combinedDirectoryBusinesses.length,
      communityAdCount: communityAds.length,
      ready,
      error,
      refresh,
    }),
    [businesses, marketplaceItems, settings, combinedDirectoryBusinesses.length, communityAds.length, ready, error, refresh],
  );

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
};

export const useData = () => {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error('useData must be used within a DataProvider');
  return ctx;
};
