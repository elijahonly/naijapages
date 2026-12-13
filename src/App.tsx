import { useEffect, useRef } from 'react';
import { AccountBanner } from './components/AccountBanner';
import { AnnouncementBar } from './components/AnnouncementBar';
import { Footer } from './components/Footer';
import { DataNotice } from './components/layout/DataNotice';
import { Header } from './components/layout/Header';
import { Toast } from './components/layout/Toast';
import { useData } from './context/DataContext';
import { UiProvider } from './context/UiContext';
import { type Route, useHash, usePathname, useRoute } from './lib/router';
import { AboutPage } from './pages/AboutPage';
import { BusinessPage } from './pages/BusinessPage';
import { ContactPage } from './pages/ContactPage';
import { ExplorePage } from './pages/ExplorePage';
import { HomePage } from './pages/HomePage';
import { MarketplaceItemPage } from './pages/MarketplaceItemPage';
import { MarketplacePage } from './pages/MarketplacePage';
import { NotFoundPage } from './pages/NotFoundPage';
import { StatesPage } from './pages/StatesPage';

function pageFor(route: Route) {
  switch (route.name) {
    case 'home':
      return <HomePage />;
    case 'explore':
    case 'state':
    case 'category':
      return <ExplorePage />;
    case 'business':
      return <BusinessPage id={route.id} />;
    case 'states':
      return <StatesPage />;
    case 'marketplace':
      return <MarketplacePage />;
    case 'marketplaceItem':
      return <MarketplaceItemPage id={route.id} />;
    case 'about':
      return <AboutPage />;
    case 'contact':
      return <ContactPage />;
    default:
      return <NotFoundPage />;
  }
}

/**
 * Moving between pages should feel like moving between pages: start at the top (or at the #anchor that was asked for), and
 * hand keyboard and screen-reader focus to the new content instead of leaving it on a link that no longer exists.
 */
function useNavigationEffects() {
  const pathname = usePathname();
  const hash = useHash();
  const first = useRef(true);

  useEffect(() => {
    const anchor = hash && !hash.startsWith('#/') ? hash.slice(1) : '';
    const target = anchor ? document.getElementById(anchor) : null;
    if (target) {
      requestAnimationFrame(() => target.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    } else if (!first.current || window.location.pathname !== '/') {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    }
    if (!first.current && !target) document.getElementById('main')?.focus({ preventScroll: true });
    first.current = false;
  }, [pathname, hash]);
}

function AppShell() {
  const route = useRoute();
  const { settings } = useData();
  useNavigationEffects();

  return (
    <div className="flex min-h-svh flex-col bg-ink-50 text-ink-900 dark:bg-ink-950 dark:text-ink-100">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-full focus:bg-ivory focus:px-5 focus:py-3 focus:text-sm focus:font-semibold focus:text-ink-950 focus:shadow-xl"
      >
        Skip to main content
      </a>
      <AnnouncementBar enabled={settings.announcementEnabled} text={settings.announcementText} />
      <AccountBanner />
      <Header />
      <main id="main" tabIndex={-1} className="flex-1 outline-none">
        {pageFor(route)}
      </main>
      <Footer />
      <Toast />
      <DataNotice />
    </div>
  );
}

export default function App() {
  return (
    <UiProvider>
      <AppShell />
    </UiProvider>
  );
}
