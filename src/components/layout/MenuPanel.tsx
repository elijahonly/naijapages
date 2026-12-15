import { Bookmark, Camera, ClipboardList, Info, LayoutDashboard, LogIn, LogOut, Loader2, Mail, Moon, PhoneCall, ShieldCheck, ShoppingBag, Sun, Trash2, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useUi } from '../../context/UiContext';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { useModal } from '../../hooks/useModal';
import { cn } from '../../lib/cn';
import { friendlyError } from '../../lib/errors';
import { exploreUrl } from '../../lib/exploreQuery';
import { navigate, paths, type RouteName } from '../../lib/router';
import { Button } from '../ui/Button';

export const PRIMARY_NAV: ReadonlyArray<{ label: string; to: string; routes: RouteName[] }> = [
  { label: 'Directory', to: paths.explore, routes: ['explore', 'category'] },
  { label: 'Marketplace', to: paths.marketplace, routes: ['marketplace'] },
  { label: 'Categories', to: '/#categories', routes: [] },
  { label: 'Locations', to: paths.states, routes: ['states', 'state'] },
];

export function initialsOf(name?: string | null, email?: string | null): string {
  if (name) {
    const parts = name.trim().split(/\s+/);
    return parts.length >= 2 ? `${parts[0][0]}${parts[1][0]}`.toUpperCase() : name.slice(0, 2).toUpperCase();
  }
  return email ? email.slice(0, 2).toUpperCase() : 'NP';
}

export function Avatar({ className }: { className?: string }) {
  const { currentUser } = useAuth();
  if (!currentUser) return null;
  return currentUser.photoURL ? (
    <img src={currentUser.photoURL} alt="" className={cn('rounded-full object-cover', className)} />
  ) : (
    <span className={cn('grid place-items-center rounded-full bg-jade-600 text-xs font-bold text-white', className)}>{initialsOf(currentUser.displayName, currentUser.email)}</span>
  );
}

/**
 * Everything that is not primary navigation: account, saved businesses, theme, emergency numbers and the small pages.
 * A card under the button on desktop; a full-screen sheet on phones (where it also carries the primary navigation).
 */
export function MenuPanel({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useModal(onClose);
  useFocusTrap(ref);

  const ui = useUi();
  const { currentUser, logout, openAuthModal, isAdmin, emailVerified, updateAvatar, removeAvatar } = useAuth();
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const go = (to: string) => {
    onClose();
    navigate(to);
  };
  const run = (fn: () => void) => () => {
    onClose();
    fn();
  };

  const withAvatar = async (task: () => Promise<unknown>, fallback: string) => {
    setAvatarError(null);
    setAvatarBusy(true);
    try {
      await task();
    } catch (err) {
      setAvatarError(friendlyError(err, fallback));
    } finally {
      setAvatarBusy(false);
    }
  };

  const row = 'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[15px] font-medium text-ink-800 hover:bg-ink-100 dark:text-ink-100 dark:hover:bg-ink-800';
  const icon = 'h-[18px] w-[18px] shrink-0 text-ink-500 dark:text-ink-300';

  return (
    <div className="fixed inset-0 z-[60]">
      <div className="absolute inset-0 bg-ink-950/50 backdrop-blur-[2px] animate-fade-in" onClick={onClose} aria-hidden="true" />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        className="absolute inset-y-0 right-0 flex w-full animate-sheet-up flex-col overflow-y-auto bg-ink-50 text-ink-900 dark:bg-ink-950 dark:text-ink-100 sm:inset-y-auto sm:right-5 sm:top-[4.25rem] sm:max-h-[calc(100svh-5.5rem)] sm:w-[23rem] sm:rounded-3xl sm:shadow-2xl sm:ring-1 sm:ring-ink-200 dark:sm:ring-ink-800"
      >
        <div className="flex items-center justify-between px-5 pb-1 pt-4 sm:hidden">
          <span className="type-subtitle text-2xl">Menu</span>
          <button type="button" onClick={onClose} aria-label="Close menu" className="grid h-10 w-10 place-items-center rounded-full hover:bg-ink-100 dark:hover:bg-ink-800">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Account */}
        <div className="px-5 pb-4 pt-3 sm:pt-5">
          {currentUser ? (
            <div>
              <div className="flex items-center gap-3">
                <Avatar className="h-12 w-12 shrink-0 text-sm ring-2 ring-jade-500/40" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{currentUser.displayName || 'Naija Explorer'}</p>
                  <p className="truncate text-xs text-ink-500 dark:text-ink-300">{currentUser.email}</p>
                </div>
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="sr-only"
                aria-label="Upload profile photo"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void withAvatar(() => updateAvatar(file), 'Could not upload profile photo.');
                }}
              />
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold', emailVerified ? 'bg-jade-50 text-jade-700 dark:bg-jade-950 dark:text-jade-300' : 'bg-brass-50 text-brass-700 dark:bg-brass-950/60 dark:text-brass-300')}>
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  {emailVerified ? 'Email verified' : 'Email not verified'}
                </span>
                {isAdmin && <span className="rounded-full bg-ink-900 px-2.5 py-1 text-[11px] font-semibold text-white dark:bg-ivory dark:text-ink-950">Admin</span>}
                <span className="flex-1" />
                <button type="button" disabled={avatarBusy} onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-ink-700 ring-1 ring-inset ring-ink-200 hover:bg-ink-100 disabled:opacity-60 dark:text-ink-100 dark:ring-ink-700 dark:hover:bg-ink-800">
                  {avatarBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Camera className="h-3.5 w-3.5" aria-hidden="true" />}
                  {currentUser.photoURL ? 'Change photo' : 'Add photo'}
                </button>
                {currentUser.photoURL && (
                  <button type="button" disabled={avatarBusy} aria-label="Remove profile photo" title="Remove profile photo" onClick={() => void withAvatar(removeAvatar, 'Could not remove profile photo.')} className="grid h-8 w-8 place-items-center rounded-full text-rose-600 hover:bg-rose-50 disabled:opacity-60 dark:text-rose-400 dark:hover:bg-rose-950/40">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              {avatarError && <p role="alert" className="mt-2 text-xs text-rose-600 dark:text-rose-400">{avatarError}</p>}
            </div>
          ) : (
            <div>
              <p className="type-subtitle text-[1.7rem] leading-tight">Welcome to NaijaPages</p>
              <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">Sign in to list a business, save places and post ads.</p>
              <Button className="mt-4 w-full" leading={<LogIn className="h-4 w-4" />} onClick={run(() => openAuthModal('signin'))}>
                Sign in or create an account
              </Button>
            </div>
          )}
        </div>

        {/* Primary navigation (phones only: desktop has it in the bar) */}
        <nav aria-label="Main" className="border-t border-ink-200 px-3 py-3 dark:border-ink-800 lg:hidden">
          {PRIMARY_NAV.map((item) => (
            <button key={item.label} type="button" onClick={() => go(item.to)} className="type-subtitle block w-full rounded-xl px-3 py-2 text-left text-[1.6rem] hover:bg-ink-100 dark:hover:bg-ink-800">
              {item.label}
            </button>
          ))}
        </nav>

        <div className="border-t border-ink-200 px-3 py-3 dark:border-ink-800">
          <button type="button" className={row} onClick={() => go(exploreUrl({ saved: true }))}>
            <Bookmark className={icon} aria-hidden="true" />
            <span className="flex-1">Saved businesses</span>
            {ui.bookmarks.length > 0 && <span className="rounded-full bg-ink-200 px-2 py-0.5 text-xs font-semibold tabular-nums dark:bg-ink-800">{ui.bookmarks.length}</span>}
          </button>
          {currentUser && (
            <button type="button" className={row} onClick={run(ui.openMySubmissions)}>
              <ClipboardList className={icon} aria-hidden="true" />
              My submissions
            </button>
          )}
          <button type="button" className={row} onClick={run(ui.openPostAd)}>
            <ShoppingBag className={icon} aria-hidden="true" />
            Post an ad
          </button>
          {isAdmin && (
            <button type="button" className={row} onClick={() => go(paths.admin())}>
              <LayoutDashboard className={icon} aria-hidden="true" />
              Admin dashboard
            </button>
          )}
          <button type="button" className={row} onClick={run(ui.openEmergency)}>
            <PhoneCall className={icon} aria-hidden="true" />
            Emergency hotlines
          </button>
          <button type="button" role="switch" aria-checked={ui.isDarkMode} className={row} onClick={ui.toggleDarkMode}>
            {ui.isDarkMode ? <Moon className={icon} aria-hidden="true" /> : <Sun className={icon} aria-hidden="true" />}
            <span className="flex-1">Dark mode</span>
            <span aria-hidden="true" className={cn('relative h-6 w-10 rounded-full transition-colors', ui.isDarkMode ? 'bg-jade-600' : 'bg-ink-300')}>
              <span className={cn('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-[left]', ui.isDarkMode ? 'left-[1.1rem]' : 'left-0.5')} />
            </span>
          </button>
        </div>

        <div className="border-t border-ink-200 px-3 py-3 dark:border-ink-800">
          <button type="button" className={row} onClick={() => go(paths.about)}>
            <Info className={icon} aria-hidden="true" />
            About NaijaPages
          </button>
          <button type="button" className={row} onClick={() => go(paths.contact)}>
            <Mail className={icon} aria-hidden="true" />
            Contact us
          </button>
          {currentUser && (
            <button
              type="button"
              className={cn(row, 'text-rose-600 dark:text-rose-400')}
              onClick={async () => {
                onClose();
                await logout();
              }}
            >
              <LogOut className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
              Sign out
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
