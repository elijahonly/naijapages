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
  const { marketplaceItems, businesses } = useData();
  const ui = useUi();
  // `?category=phones-tablets` (from the homepage's category tiles) opens the marketplace on that category.
  const category = marketplaceCategoryFromParam(useQueryParams().get('category')) ?? 'All';

  useSeo({
    title: 'Marketplace: buy and sell across Nigeria | NaijaPages',
    description: 'Buy and sell directly across Nigeria: phones, vehicles, property, fashion and more, from members and businesses in every state.',
    path: paths.marketplace,
    jsonLd: [breadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'Marketplace', path: paths.marketplace }])],
  });

  return (
    <>
      <PageBand>
        <Breadcrumbs trail={[{ label: 'Home', to: paths.home }, { label: 'Marketplace' }]} className="text-ivory/65 [&_a:hover]:text-ivory" />
        <h1 className="type-display mt-6 max-w-3xl text-[clamp(2.4rem,5.4vw,4.5rem)]">Buy and sell directly across Nigeria.</h1>
        <p className="mt-4 max-w-xl text-base leading-relaxed text-ivory/70 sm:text-[17px]">
          Tokunbo cars, brand new gadgets, solar systems, agbada fashion and property, from Computer Village and Alaba to every state.
        </p>
        <Button variant="brass" size="lg" className="mt-8" leading={<Plus className="h-4 w-4" aria-hidden="true" />} onClick={ui.openPostAd}>
          Post a free ad
        </Button>
      </PageBand>
      <Container className="py-8 sm:py-10">
        <MarketplaceView
          key={category}
          initialCategory={category}
          items={marketplaceItems}
          businesses={businesses}
          onSelectItem={ui.openProduct}
          onOpenPostAd={ui.openPostAd}
          onOpenSellerBusiness={ui.openSellerBusiness}
        />
      </Container>
    </>
  );
}
