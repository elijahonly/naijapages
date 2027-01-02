import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/apiClient';
import { MARKET_PAGE_SIZE } from '../data/marketFilters';
import type { MarketFilters } from '../data/marketplaceFeed';
import type { MarketPage } from './marketWatch';

interface FeedPage extends MarketPage {
  counts: Record<string, number>;
  refreshPreview?: boolean;
  retryAt?: number;
}

const empty: FeedPage = { items: [], more: false, counts: {} };

/** The homepage asks for a short preview. The marketplace pages through filtered results on demand. */
export function useMarketLinks(filters?: MarketFilters) {
  const params = new URLSearchParams({ view: filters ? 'grid' : 'preview' });
  if (filters) {
    if (filters.q.trim()) params.set('q', filters.q.trim());
    if (filters.state) params.set('state', filters.state);
    if (filters.category !== 'All') params.set('category', filters.category);
    if (filters.price !== 'all') params.set('price', filters.price);
    if (filters.sort.startsWith('price')) params.set('sort', filters.sort);
  }
  // The sources do not supply a confirmed condition. Never assume an item is new or used.
  const debounce = params.has('q');
  const key = filters && filters.condition !== 'All' ? '' : params.toString();
  const [extra, setExtra] = useState(0);
  useEffect(() => setExtra(0), [key, filters?.q, filters?.category, filters?.state, filters?.condition, filters?.price, filters?.sort]);
  const [request, setRequest] = useState({ key, page: 1, retry: 0 });
  const [result, setResult] = useState({ key: '', page: 0, data: empty, failed: false });
  const data = result.key === key ? result.data : empty;
  const failed = !!key && result.key === key && result.failed;
  const page = request.key === key ? request.page : 1;
  const loading = !!key && !failed && (result.key !== key || result.page < page);

  useEffect(() => {
    if (request.key !== key) {
      setRequest({ key, page: 1, retry: 0 });
      setResult({ key, page: 0, data: empty, failed: false });
      return;
    }
    if (!key) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const next = await apiFetch<FeedPage>('/api/v1/marketplace/links?' + key + '&page=' + page, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setResult(previous => {
          const prior = page > 1 ? previous.data : empty;
          const items = new Map(prior.items.map(item => [item.id, item]));
          for (const item of next.items) items.set(item.id, item);
          return { key, page, failed: false, data: {
            items: [...items.values()], more: next.more, counts: next.counts ?? prior.counts,
            refreshPreview: next.refreshPreview,
            retryAt: page === 1 ? next.retryAt : prior.retryAt,
          } };
        });
      } catch {
        if (!controller.signal.aborted) setResult(previous => ({ ...previous, key, failed: true }));
      }
    }, page === 1 && debounce ? 220 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [key, request, page, debounce]);

  // Only the Preview asks for polling. Keep the current results on screen,
  // and do not reorder a list once the visitor has paged through it.
  useEffect(() => {
    if (!data.refreshPreview || failed || page !== 1 || extra > 0) return;
    const refresh = () => {
      if (document.visibilityState === 'visible' && (!data.retryAt || Date.now() >= data.retryAt)) {
        setRequest(previous => previous.key === key && previous.page === 1
          ? { ...previous, retry: previous.retry + 1 } : previous);
      }
    };
    const timer = window.setInterval(refresh, 30_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [data.refreshPreview, data.retryAt, failed, page, key, extra]);

  const total = Object.values(data.counts).reduce((sum, n) => sum + n, 0);
  return {
    ...data, total, failed, loading,
    limit: (Math.max(1, result.key === key ? result.page : 1) + extra) * MARKET_PAGE_SIZE,
    loadMore: () => {
      if (data.more && !failed) setRequest({ key, page: page + 1, retry: 0 });
      else setExtra(n => n + 1);
    },
    retry: () => {
      setResult(previous => ({ ...previous, failed: false }));
      setRequest({ key, page, retry: request.retry + 1 });
    },
  };
}
