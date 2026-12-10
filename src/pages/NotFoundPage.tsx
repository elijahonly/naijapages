import { SearchX } from 'lucide-react';
import { SearchBox } from '../components/search/SearchBox';
import { ButtonLink } from '../components/ui/Button';
import { PageBand } from '../components/ui/PageBand';
import { Container } from '../components/ui/Container';
import { useSeo } from '../lib/seo';
import { paths } from '../lib/router';

export function NotFoundPage() {
  useSeo({ title: 'Page not found | NaijaPages', description: 'This page could not be found. Search NaijaPages or browse businesses across Nigeria.', path: '/404', noindex: true });
  return (
    <>
      <PageBand>
        <div className="max-w-2xl">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-white/10 text-brass-300">
            <SearchX className="h-6 w-6" aria-hidden="true" />
          </span>
          <h1 className="type-display mt-6 text-[clamp(2.4rem,5vw,4rem)]">We couldn’t find that page.</h1>
          <p className="mt-4 max-w-md text-[17px] text-ivory/70">The link may be old or mistyped. Try a search, or start from the list of states.</p>
          <SearchBox variant="hero" className="mt-8" />
        </div>
      </PageBand>
      <Container className="flex flex-wrap gap-3 py-12">
        <ButtonLink to={paths.explore} variant="primary">
          Explore businesses
        </ButtonLink>
        <ButtonLink to={paths.states} variant="outline">
          Browse by state
        </ButtonLink>
        <ButtonLink to={paths.home} variant="ghost">
          Back to the homepage
        </ButtonLink>
      </Container>
    </>
  );
}
