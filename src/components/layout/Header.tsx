import { LayoutDashboard, Menu, Plus, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useUi } from '../../context/UiContext';
import { cn } from '../../lib/cn';
import { navigate, paths, useRoute } from '../../lib/router';
import { Logo } from '../brand/Logo';
import { Button } from '../ui/Button';
import { Link } from '../ui/Link';
import { Avatar, MenuPanel, PRIMARY_NAV } from './MenuPanel';

/** True while the hero is still behind the navigation, so the bar can stay transparent over it. */
function useOverHero(routeKey: string): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const hero = document.querySelector('[data-hero]');
      setOver(hero ? hero.getBoundingClientRect().bottom > 96 : false);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    // The page mounts its band in the same commit; measure once it exists, then keep watching.
    frame = requestAnimationFrame(update);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [routeKey]);
  return over;
}

export function Header() {
  const route = useRoute();
  const ui = useUi();
  const { currentUser, isAdmin, ban } = useAuth();
  const canOpenAdmin = Boolean(currentUser && isAdmin && !ban);
  const [menuOpen, setMenuOpen] = useState(false);
  const overHero = useOverHero(JSON.stringify(route));

  // "/" opens search, the way most large sites do (unless you are already typing somewhere).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      e.preventDefault();
      // If the page band already has a search box in view, use that; otherwise open the quick-search overlay.
      const bandSearch = document.querySelector<HTMLInputElement>('[data-hero] input[role="combobox"]');
      if (bandSearch && overHero) bandSearch.focus();
      else ui.openSearch();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [overHero, ui]);

  const tone = overHero ? 'onHero' : 'solid';

  return (
    <>
      <header
        className={cn(
          'sticky top-0 z-40 transition-[background-color,backdrop-filter,border-color,color] duration-300',
          tone === 'onHero' ? 'surface-dark border-b border-white/10 bg-ink-950/45 text-white backdrop-blur-xl' : 'glass-light border-b border-ink-900/5 text-ink-900 dark:glass dark:border-white/10 dark:text-ivory',
        )}
      >
        <div className="mx-auto flex h-[4.25rem] w-full max-w-[1240px] items-center gap-2 px-3 min-[440px]:gap-4 min-[440px]:px-5 sm:px-8 lg:px-10">
          <Link to={paths.home} aria-label="NaijaPages, home" className="-ml-1 rounded-lg p-1">
            <Logo className="max-[360px]:gap-1.5 max-[360px]:[&>span]:text-xl" />
          </Link>

          <nav aria-label="Main" className="mx-auto hidden items-center gap-1 lg:flex">
            {PRIMARY_NAV.map((item) => {
              const active = item.routes.includes(route.name);
              return (
                <Link
                  key={item.label}
                  to={item.to}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'relative rounded-full px-3.5 py-2 text-[15px] font-medium transition-colors',
                    'after:absolute after:inset-x-3.5 after:-bottom-0.5 after:h-0.5 after:rounded-full after:bg-brass-400 after:transition-opacity',
                    active ? 'after:opacity-100' : 'after:opacity-0',
                    tone === 'onHero' ? 'text-ivory/80 hover:text-ivory' : 'text-ink-600 hover:text-ink-900 dark:text-ink-200 dark:hover:text-white',
                    active && (tone === 'onHero' ? 'text-ivory' : 'text-ink-900 dark:text-white'),
                  )}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="ml-auto flex items-center gap-2 lg:ml-0">
            {/* The hero carries its own search, so the bar only offers one once it is out of sight. */}
            <button
              type="button"
              onClick={ui.openSearch}
              aria-label="Search"
              aria-keyshortcuts="/"
              className={cn(
                'items-center gap-2 rounded-full text-sm transition-colors',
                overHero ? 'hidden' : 'inline-flex',
                'h-10 w-10 justify-center sm:w-auto sm:px-4',
                'text-ink-700 hover:bg-ink-100 dark:text-ink-100 dark:hover:bg-white/10 sm:bg-ink-100/80 sm:dark:bg-white/10',
              )}
            >
              <Search className="h-[18px] w-[18px]" aria-hidden="true" />
              <span className="hidden sm:inline">Search</span>
              <kbd className="hidden rounded border border-ink-300/70 px-1.5 text-[11px] font-medium text-ink-500 dark:border-white/20 dark:text-ink-300 xl:inline">/</kbd>
            </button>

            {canOpenAdmin && (
              <Button
                variant={overHero ? 'glass' : 'outline'}
                size="sm"
                className="max-[440px]:!px-2.5 px-3 sm:px-3.5" aria-label="Admin"
                leading={<LayoutDashboard className="h-4 w-4" aria-hidden="true" />}
                onClick={() => navigate(paths.admin())}
              >
                <span className="max-[440px]:hidden">Admin</span>
              </Button>
            )}

            {/* Wrapped, rather than passing `hidden` to Button: its own display class would win over it. */}
            <span className="hidden md:inline-flex">
              <Button variant={overHero ? 'brass' : 'primary'} size="sm" leading={<Plus className="h-4 w-4" aria-hidden="true" />} onClick={ui.openAddBusiness}>
                List your business
              </Button>
            </span>

            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={menuOpen}
              aria-label={currentUser ? 'Open menu and account' : 'Open menu'}
              className={cn(
                'grid h-10 w-10 place-items-center rounded-full transition-colors',
                overHero ? 'bg-white/10 ring-1 ring-inset ring-white/15 hover:bg-white/15' : 'bg-ink-100/80 hover:bg-ink-200/80 dark:bg-white/10 dark:hover:bg-white/15',
              )}
            >
              {currentUser ? <Avatar className="h-8 w-8" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
            </button>
          </div>
        </div>
      </header>
      {menuOpen && <MenuPanel onClose={() => setMenuOpen(false)} />}
    </>
  );
}
