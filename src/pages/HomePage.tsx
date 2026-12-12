import { CategoryIndex } from '../components/home/CategoryIndex';
import { FeaturedDiscoveries } from '../components/home/FeaturedDiscoveries';
import { Hero } from '../components/home/Hero';
import { JoinSection } from '../components/home/JoinSection';
import { LocationsSection } from '../components/home/LocationsSection';
import { MarketplaceShowcase } from '../components/home/MarketplaceShowcase';
import { organizationJsonLd, useSeo, websiteJsonLd } from '../lib/seo';

export function HomePage() {
  useSeo({
    title: 'NaijaPages | Discover businesses across Nigeria',
    description: 'Find businesses, services and places across all 36 states and the FCT of Nigeria. Explore the map, search by name, category or place, and contact businesses directly.',
    path: '/',
    jsonLd: [websiteJsonLd(), organizationJsonLd()],
  });
  return (
    <>
      <Hero />
      <MarketplaceShowcase />
      <CategoryIndex />
      <FeaturedDiscoveries />
      <LocationsSection />
      <JoinSection />
    </>
  );
}
