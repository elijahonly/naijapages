import { Plus } from 'lucide-react';
import { MarketplaceView } from '../components/MarketplaceView';
import { Breadcrumbs } from '../components/ui/Breadcrumbs';
import { Button } from '../components/ui/Button';
import { Container } from '../components/ui/Container';
import { PageBand } from '../components/ui/PageBand';
import { useData } from '../context/DataContext';
import { useUi } from '../context/UiContext';
import { marketplaceCategoryFromParam } from '../data/marketplaceData';
import { paths, useQueryParams } from '../lib/router';
import { breadcrumbJsonLd, useSeo } from '../lib/seo';

export function MarketplacePage() {
  const { marketplaceItems, ready } = useData();
  const ui = useUi();
  // `?category=phones-tablets` (from the homepage's category tiles) opens the marketplace on that category.
  const params = useQueryParams();
  const category = marketplaceCategoryFromParam(params.get('category')) ?? 'All';
  // Older ?source=web links now open the same feed and keep their category.
  useSeo({
    title: 'Marketplace: buy and sell across Nigeria | NaijaPages',
    description: 'Search NaijaPages ads and offers from other marketplaces across Nigeria by product, price and location.',
    path: paths.marketplace,
    jsonLd: [breadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'Marketplace', path: paths.marketplace }])],
  });

  return (
    <>
      <PageBand innerClassName="pb-6 pt-[5.25rem] sm:pb-10 sm:pt-[6.5rem]">
        <Breadcrumbs trail={[{ label: 'Home', to: paths.home }, { label: 'Marketplace' }]} className="text-ivory/65 [&_a:hover]:text-ivory" />
        <div className="mt-3 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="type-display text-[clamp(2.2rem,4vw,3.8rem)]">Buy and sell across Nigeria</h1>
            <p className="mt-3 max-w-2xl leading-relaxed text-ivory/75">
              Shop NaijaPages ads and offers from other marketplaces.
            </p>
          </div>
          <Button variant="brass" size="lg" leading={<Plus className="h-4 w-4" aria-hidden="true" />} onClick={ui.openPostAd}>
            Post a free ad
          </Button>
        </div>
      </PageBand>
      <Container className="py-5 sm:py-8">
        <MarketplaceView
          key={category}
          initialCategory={category}
          items={marketplaceItems}
          ready={ready}
          onSelectItem={ui.openProduct}
          onOpenPostAd={ui.openPostAd}
          onOpenSellerBusiness={ui.openSellerBusiness}
        />
      </Container>
    </>
  );
}
