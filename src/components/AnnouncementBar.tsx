import { Megaphone, X } from 'lucide-react';
import React, { useState } from 'react';
import { hashString } from '../lib/daily';

interface AnnouncementBarProps {
  enabled: boolean;
  text: string;
}

/** Site-wide notice edited by admins (Settings → Announcement). Dismissal is remembered per message for the session. */
export const AnnouncementBar: React.FC<AnnouncementBarProps> = ({ enabled, text }) => {
  const key = `np_ann_${hashString(text)}`;
  const [dismissed, setDismissed] = useState(() => {
    try {
      return sessionStorage.getItem(key) === '1';
    } catch {
      return false;
    }
  });
  if (!enabled || !text || dismissed) return null;
  return (
    <div role="status" className="relative flex items-center justify-center gap-2 bg-brass-400 px-12 py-2 text-[13px] font-semibold text-ink-950">
      <Megaphone className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="text-center leading-snug">{text}</span>
      <button
        type="button"
        aria-label="Dismiss announcement"
        onClick={() => {
          setDismissed(true);
          try {
            sessionStorage.setItem(key, '1');
          } catch {
            /* ignore */
          }
        }}
        className="absolute right-3 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full hover:bg-black/10"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
};
