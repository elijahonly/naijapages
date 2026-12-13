/**
 * App-wide interface state: which dialog is open, the toast, saved businesses and the theme.
 *
 * This used to live inside App.tsx, which made every page depend on one 800-line component. Pages and the header now
 * ask for what they need (`useUi().openBusiness(b)`) and `ModalHost` renders whichever dialog is open.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ModalHost } from '../components/ModalHost';
import type { ReportTarget } from '../components/ReportModal';
import { useLocalStorage } from '../hooks/useLocalStorage';
import { useTheme } from '../hooks/useTheme';
import { navigate, replaceQuery, useQueryParams } from '../lib/router';
import { applyHead, buildHead, businessSeo, marketplaceItemSeo } from '../lib/seo';
import { addFavourite, removeFavourite, submitAd, submitBusiness, syncFavourites, updateMyBusiness, type AdInput, type BusinessInput } from '../services/content';
import type { Business, MarketplaceItem } from '../types';
import { AUTH_TOAST_EVENT, useAuth } from './AuthContext';
import { useData } from './DataContext';

export interface UiApi {
  isDarkMode: boolean;
  toggleDarkMode: () => void;
  bookmarks: string[];
  toggleBookmark: (id: string) => void;
  toast: (message: string) => void;
  toastMessage: string | null;
  openBusiness: (business: Business) => void;
  openShare: (business: Business) => void;
  openQr: (business: Business) => void;
  openAddBusiness: () => void;
  openEditBusiness: (business: Business) => void;
  openPostAd: () => void;
  openEmergency: () => void;
  openMySubmissions: () => void;
  openProduct: (item: MarketplaceItem) => void;
  openSellerBusiness: (businessId: string) => void;
  openReport: (target: ReportTarget) => void;
  isSearchOpen: boolean;
  openSearch: () => void;
  closeSearch: () => void;
}

const UiContext = createContext<UiApi | undefined>(undefined);

export function useUi(): UiApi {
  const ctx = useContext(UiContext);
  if (!ctx) throw new Error('useUi must be used inside <UiProvider>');
  return ctx;
}

export function UiProvider({ children }: { children: ReactNode }) {
  const { businesses, marketplaceItems, settings, ready } = useData();
  const { currentUser, userProfile, requireMember, isAdmin } = useAuth();
  const { isDarkMode, toggleDarkMode } = useTheme();

  // Saved businesses stay on this device; when signed in they are also synced to the member's account.
  const [bookmarks, setBookmarks] = useLocalStorage<string[]>('naijapages_bookmarks_v1', []);

  const [detailsBusiness, setDetailsBusiness] = useState<Business | null>(null);
  const [shareBusiness, setShareBusiness] = useState<Business | null>(null);
  const [qrBusiness, setQrBusiness] = useState<Business | null>(null);
  const [claimBusiness, setClaimBusiness] = useState<Business | null>(null);
  const [editingBusiness, setEditingBusiness] = useState<Business | null>(null);
  const [isAddOpen, setAddOpen] = useState(false);
  const [isPostAdOpen, setPostAdOpen] = useState(false);
  const [isEmergencyOpen, setEmergencyOpen] = useState(false);
  const [isMySubmissionsOpen, setMySubmissionsOpen] = useState(false);
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<MarketplaceItem | null>(null);
  const [isSearchOpen, setSearchOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  const toast = useCallback((message: string) => {
    window.clearTimeout(toastTimer.current);
    setToastMessage(message);
    toastTimer.current = window.setTimeout(() => setToastMessage(null), 4500);
  }, []);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  useEffect(() => {
    const onAuthToast = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string }>).detail;
      if (detail?.message) toast(detail.message);
    };
    window.addEventListener(AUTH_TOAST_EVENT, onAuthToast);
    return () => window.removeEventListener(AUTH_TOAST_EVENT, onAuthToast);
  }, [toast]);

  // Sync device bookmarks with the account's favourites when signed in.
  useEffect(() => {
    if (!currentUser?.uid) return;
    let cancelled = false;
    void syncFavourites(bookmarks)
      .then((serverIds) => {
        if (!cancelled && Array.isArray(serverIds)) setBookmarks(serverIds);
      })
      .catch(() => {
        // Offline: keep the local list.
      });
    return () => {
      cancelled = true;
    };
    // Only when the signed-in member changes; bookmarks are read once at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.uid]);

  // ---- A business's details are addressable: /explore?b=<id> opens them, and opening them sets that URL ---------------
  const params = useQueryParams();
  const deepLinkId = params.get('b');

  const setUrlBusiness = useCallback((id: string | null) => {
    const next = new URLSearchParams(window.location.search);
    if (id) next.set('b', id);
    else next.delete('b');
    replaceQuery(next);
  }, []);

  const openBusiness = useCallback(
    (business: Business) => {
      setDetailsBusiness(business);
      setUrlBusiness(business.id);
    },
    [setUrlBusiness],
  );

  const closeBusiness = useCallback(() => {
    setDetailsBusiness(null);
    setUrlBusiness(null);
  }, [setUrlBusiness]);

  useEffect(() => {
    if (!deepLinkId) {
      setDetailsBusiness((current) => (current ? null : current));
      return;
    }
    const match = businesses.find((b) => b.id === deepLinkId);
    if (match) setDetailsBusiness((current) => (current?.id === match.id ? current : match));
    else if (ready) {
      toast('That business is no longer listed.');
      setUrlBusiness(null);
    }
  }, [deepLinkId, businesses, ready, toast, setUrlBusiness]);

  // Apply per-post SEO metadata (canonical URL, OpenGraph, Twitter card, JSON-LD) while a listing modal is open.
  useEffect(() => {
    if (detailsBusiness) {
      applyHead(buildHead(businessSeo(detailsBusiness)));
    } else if (selectedProduct) {
      applyHead(buildHead(marketplaceItemSeo(selectedProduct)));
    }
  }, [detailsBusiness, selectedProduct]);

  // ---- Actions -----------------------------------------------------------------------------------------------------
  const toggleBookmark = useCallback(
    (id: string) => {
      const exists = bookmarks.includes(id);
      setBookmarks((prev) => (prev.includes(id) ? prev.filter((b) => b !== id) : [...prev, id]));
      toast(exists ? 'Removed from your saved list' : 'Saved. Find it any time under Saved.');
      if (currentUser) {
        void (exists ? removeFavourite(id) : addFavourite(id))
          .then((serverIds) => {
            if (Array.isArray(serverIds)) setBookmarks(serverIds);
          })
          .catch(() => {
            // Keep the optimistic state.
          });
      }
    },
    [bookmarks, currentUser, setBookmarks, toast],
  );

  const openAddBusiness = useCallback(() => {
    if (requireMember('list your business')) {
      setEditingBusiness(null);
      setAddOpen(true);
    }
  }, [requireMember]);

  const openEditBusiness = useCallback(
    (business: Business) => {
      if (requireMember('edit your business')) {
        setEditingBusiness(business);
        setAddOpen(true);
      }
    },
    [requireMember],
  );

  const openPostAd = useCallback(() => {
    if (requireMember('post an ad')) setPostAdOpen(true);
  }, [requireMember]);

  const openReport = useCallback(
    (target: ReportTarget) => {
      if (requireMember('report this')) setReportTarget(target);
    },
    [requireMember],
  );

  const openSellerBusiness = useCallback(
    (businessId: string) => {
      const business = businesses.find((b) => b.id === businessId);
      if (business) openBusiness(business);
      else toast('That business could not be found in the directory.');
    },
    [businesses, openBusiness, toast],
  );

  // Saved as "pending"; an admin approves a listing before it appears publicly.
  const handleAddBusiness = useCallback(
    async (input: BusinessInput) => {
      if (!currentUser) throw new Error('Please sign in first.');
      await submitBusiness(currentUser, userProfile?.displayName, input);
      toast(`"${input.name}" was submitted for review. Track it under My Submissions.`);
    },
    [currentUser, userProfile?.displayName, toast],
  );

  const handleUpdateBusiness = useCallback(
    async (id: string, input: BusinessInput) => {
      if (!currentUser) throw new Error('Please sign in first.');
      const updated = await updateMyBusiness(id, input);
      setDetailsBusiness((current) => (current?.id === id ? updated : current));
      toast(`"${updated.name}" has been updated.`);
    },
    [currentUser, toast],
  );

  const handlePostAd = useCallback(
    async (input: AdInput) => {
      if (!currentUser) throw new Error('Please sign in first.');
      const { status } = await submitAd(currentUser, userProfile?.displayName, input, settings.adsNeedApproval);
      if (status === 'active') {
        toast('Your ad is live on the Marketplace.');
        navigate('/marketplace');
      } else {
        toast('Your ad was submitted and will appear once our team approves it.');
      }
    },
    [currentUser, userProfile?.displayName, settings.adsNeedApproval, toast],
  );

  const ownBusinesses = useMemo(() => (currentUser ? businesses.filter((b) => b.ownerId === currentUser.uid) : []), [businesses, currentUser]);

  const api = useMemo<UiApi>(
    () => ({
      isDarkMode,
      toggleDarkMode,
      bookmarks,
      toggleBookmark,
      toast,
      toastMessage,
      openBusiness,
      openShare: setShareBusiness,
      openQr: setQrBusiness,
      openAddBusiness,
      openEditBusiness,
      openPostAd,
      openEmergency: () => setEmergencyOpen(true),
      openMySubmissions: () => setMySubmissionsOpen(true),
      openProduct: setSelectedProduct,
      openSellerBusiness,
      openReport,
      isSearchOpen,
      openSearch: () => setSearchOpen(true),
      closeSearch: () => setSearchOpen(false),
    }),
    [isDarkMode, toggleDarkMode, bookmarks, toggleBookmark, toast, toastMessage, openBusiness, openAddBusiness, openEditBusiness, openPostAd, openSellerBusiness, openReport, isSearchOpen],
  );

  return (
    <UiContext.Provider value={api}>
      {children}
      <ModalHost
        detailsBusiness={detailsBusiness}
        onCloseDetails={closeBusiness}
        shareBusiness={shareBusiness}
        onCloseShare={() => setShareBusiness(null)}
        qrBusiness={qrBusiness}
        onCloseQr={() => setQrBusiness(null)}
        claimBusiness={claimBusiness}
        onClaim={(b) => {
          if (requireMember('claim a listing')) setClaimBusiness(b);
        }}
        onCloseClaim={() => setClaimBusiness(null)}
        editingBusiness={editingBusiness}
        isAddOpen={isAddOpen}
        onCloseAdd={() => {
          setAddOpen(false);
          setEditingBusiness(null);
        }}
        isPostAdOpen={isPostAdOpen}
        onClosePostAd={() => setPostAdOpen(false)}
        isEmergencyOpen={isEmergencyOpen}
        onCloseEmergency={() => setEmergencyOpen(false)}
        isMySubmissionsOpen={isMySubmissionsOpen}
        onCloseMySubmissions={() => setMySubmissionsOpen(false)}
        reportTarget={reportTarget}
        onCloseReport={() => setReportTarget(null)}
        selectedProduct={selectedProduct}
        onCloseProduct={() => setSelectedProduct(null)}
        isSearchOpen={isSearchOpen}
        onCloseSearch={() => setSearchOpen(false)}
        isBookmarked={(id) => bookmarks.includes(id)}
        marketplaceItems={marketplaceItems}
        ownBusinesses={ownBusinesses}
        canEditQr={(b) => Boolean(isAdmin || (currentUser && b.ownerId === currentUser.uid))}
        onAddBusiness={handleAddBusiness}
        onUpdateBusiness={handleUpdateBusiness}
        onPostAd={handlePostAd}
        api={api}
      />
    </UiContext.Provider>
  );
}
