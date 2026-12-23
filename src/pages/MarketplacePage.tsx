import MarketLinks from '../components/MarketLinks';
import { Plus } from 'lucide-react';
import { MarketplaceView } from '../components/MarketplaceView';
import { Breadcrumbs } from '../components/ui/Breadcrumbs';
import { Link } from '../components/ui/Link';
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
  const params=useQueryParams();
  const category = marketplaceCategoryFromParam(params.get('category')) ?? 'All';
  const external=params.get('source')==='web';
  const link=(web:boolean)=>{
    const query=new URLSearchParams(params);
    if(web) query.set('source','web'); else query.delete('source');
    return paths.marketplace+(query.size?'?'+query:'');
  };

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
        <nav aria-label="Listing source" className="mb-6 flex items-center gap-1 rounded-full p-1 bg-ink-100 dark:bg-ink-800 w-fit max-w-full">
          {[false,true].map(web=><Link key={String(web)} to={link(web)} aria-current={web===external?'page':undefined}
            className={'rounded-full px-3 py-2.5 text-xs sm:text-sm font-bold sm:px-5 '+(web===external?'bg-ink-900 text-white dark:bg-ivory dark:text-ink-900':'text-ink-600 dark:text-ink-200')}>
            {web?'Other websites':'NaijaPages ads'}
          </Link>)}
        </nav>
        {external?<MarketLinks key={category} initialCategory={category}/>:<MarketplaceView
          key={category}
          initialCategory={category}
          items={marketplaceItems}
          businesses={businesses}
          onSelectItem={ui.openProduct}
          onOpenPostAd={ui.openPostAd}
          onOpenSellerBusiness={ui.openSellerBusiness}
        />}
      </Container>
    </>
  );
}
