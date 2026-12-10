import { AddBusinessModal } from './AddBusinessModal';
import { AuthModal } from './AuthModal';
import { BusinessDetailsModal } from './BusinessDetailsModal';
import { ClaimListingModal } from './ClaimListingModal';
import { EmergencyModal } from './EmergencyModal';
import { MySubmissionsModal } from './MySubmissionsModal';
import { PostAdModal } from './PostAdModal';
import { ProductDetailsModal } from './ProductDetailsModal';
import { QrCodeModal } from './QrCodeModal';
import { ReportModal, type ReportTarget } from './ReportModal';
import { ShareBusinessModal } from './ShareBusinessModal';
import { SearchOverlay } from './search/SearchOverlay';
import type { UiApi } from '../context/UiContext';
import type { AdInput, BusinessInput } from '../services/content';
import type { Business, MarketplaceItem } from '../types';

interface ModalHostProps {
  detailsBusiness: Business | null;
  onCloseDetails: () => void;
  shareBusiness: Business | null;
  onCloseShare: () => void;
  qrBusiness: Business | null;
  onCloseQr: () => void;
  claimBusiness: Business | null;
  onClaim: (business: Business) => void;
  onCloseClaim: () => void;
  editingBusiness: Business | null;
  isAddOpen: boolean;
  onCloseAdd: () => void;
  isPostAdOpen: boolean;
  onClosePostAd: () => void;
  isEmergencyOpen: boolean;
  onCloseEmergency: () => void;
  isMySubmissionsOpen: boolean;
  onCloseMySubmissions: () => void;
  reportTarget: ReportTarget | null;
  onCloseReport: () => void;
  selectedProduct: MarketplaceItem | null;
  onCloseProduct: () => void;
  isSearchOpen: boolean;
  onCloseSearch: () => void;
  isBookmarked: (id: string) => boolean;
  marketplaceItems: MarketplaceItem[];
  ownBusinesses: Business[];
  canEditQr: (business: Business) => boolean;
  onAddBusiness: (input: BusinessInput) => Promise<void>;
  onUpdateBusiness: (id: string, input: BusinessInput) => Promise<void>;
  onPostAd: (input: AdInput) => Promise<void>;
  api: UiApi;
}

/** Renders whichever dialog is open. State lives in UiProvider; this file is only the wiring. */
export function ModalHost(p: ModalHostProps) {
  const { api } = p;
  return (
    <>
      <BusinessDetailsModal
        business={p.detailsBusiness}
        isOpen={Boolean(p.detailsBusiness)}
        onClose={p.onCloseDetails}
        isBookmarked={Boolean(p.detailsBusiness && p.isBookmarked(p.detailsBusiness.id))}
        onToggleBookmark={() => p.detailsBusiness && api.toggleBookmark(p.detailsBusiness.id)}
        onShare={() => p.detailsBusiness && api.openShare(p.detailsBusiness)}
        onClaim={() => p.detailsBusiness && p.onClaim(p.detailsBusiness)}
        onReport={api.openReport}
        marketplaceItems={p.marketplaceItems}
        onSelectProduct={api.openProduct}
        onPostProductForBusiness={api.openPostAd}
        onEdit={(business) => {
          p.onCloseDetails();
          api.openEditBusiness(business);
        }}
        onOpenQr={() => p.detailsBusiness && api.openQr(p.detailsBusiness)}
      />

      <ProductDetailsModal
        item={p.selectedProduct}
        isOpen={Boolean(p.selectedProduct)}
        onClose={p.onCloseProduct}
        onOpenSellerBusiness={api.openSellerBusiness}
        onShare={(item) => api.toast(`Link copied for "${item.title}"`)}
        onReport={api.openReport}
      />

      <PostAdModal isOpen={p.isPostAdOpen} onClose={p.onClosePostAd} onPostAd={p.onPostAd} businesses={p.ownBusinesses} />

      <AddBusinessModal
        isOpen={p.isAddOpen}
        onClose={p.onCloseAdd}
        onAddBusiness={p.onAddBusiness}
        initialBusiness={p.editingBusiness}
        onUpdateBusiness={p.onUpdateBusiness}
      />

      <EmergencyModal isOpen={p.isEmergencyOpen} onClose={p.onCloseEmergency} />

      <ShareBusinessModal
        business={p.shareBusiness}
        isOpen={Boolean(p.shareBusiness)}
        onClose={p.onCloseShare}
        onOpenQr={() => p.shareBusiness && api.openQr(p.shareBusiness)}
      />

      <QrCodeModal
        business={p.qrBusiness}
        isOpen={Boolean(p.qrBusiness)}
        onClose={p.onCloseQr}
        onEditBusiness={
          p.qrBusiness && p.canEditQr(p.qrBusiness)
            ? (business) => {
                p.onCloseQr();
                p.onCloseDetails();
                api.openEditBusiness(business);
              }
            : undefined
        }
      />

      <ClaimListingModal
        business={p.claimBusiness}
        isOpen={Boolean(p.claimBusiness)}
        onClose={p.onCloseClaim}
        onSubmitted={(business) => api.toast(`Your claim for "${business.name}" was submitted for review.`)}
      />

      <ReportModal target={p.reportTarget} onClose={p.onCloseReport} />

      <MySubmissionsModal
        isOpen={p.isMySubmissionsOpen}
        onClose={p.onCloseMySubmissions}
        onListBusiness={api.openAddBusiness}
        onPostAd={api.openPostAd}
        onEditBusiness={api.openEditBusiness}
      />

      {p.isSearchOpen && <SearchOverlay onClose={p.onCloseSearch} />}

      <AuthModal />
    </>
  );
}
