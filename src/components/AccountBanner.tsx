import { AlertTriangle, Ban } from 'lucide-react';
import React from 'react';
import { useAuth } from '../context/AuthContext';
import { REQUIRE_VERIFIED_EMAIL } from '../lib/config';

/** Slim notice above the header: unverified email, or suspended account. Renders nothing for everyone else. */
export const AccountBanner: React.FC = () => {
  const { currentUser, ban, emailVerified, openAuthModal } = useAuth();
  if (!currentUser) return null;

  if (ban) {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-rose-700 px-4 py-2 text-[13px] text-white">
        <span className="flex items-center gap-1.5 font-semibold">
          <Ban className="h-4 w-4" aria-hidden="true" />
          Your account is suspended. You can browse, but you can’t post, review or report.
        </span>
        <button type="button" onClick={() => openAuthModal('banned')} className="font-bold underline underline-offset-2">
          Details
        </button>
      </div>
    );
  }

  if (REQUIRE_VERIFIED_EMAIL && !emailVerified) {
    return (
      <div role="status" className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-brass-200 bg-brass-100 px-4 py-2 text-[13px] text-brass-900 dark:border-brass-900 dark:bg-brass-950 dark:text-brass-100">
        <span className="flex items-center gap-1.5 font-semibold">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          Verify your email address to list businesses, post ads and write reviews.
        </span>
        <button type="button" onClick={() => openAuthModal('verify')} className="font-bold underline underline-offset-2">
          Verify now
        </button>
      </div>
    );
  }
  return null;
};
