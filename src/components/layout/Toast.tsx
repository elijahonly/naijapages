import { X } from 'lucide-react';
import { useUi } from '../../context/UiContext';

/** A short, polite confirmation at the bottom of the screen. Announced to screen readers without stealing focus. */
export function Toast() {
  const { toastMessage, toast } = useUi();
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-5 z-[90] flex justify-center px-4" role="status" aria-live="polite">
      {toastMessage && (
        <div key={toastMessage} className="surface-dark pointer-events-auto flex max-w-md animate-sheet-up items-center gap-3 rounded-full bg-ink-900 py-2.5 pl-5 pr-2.5 text-sm font-medium text-ivory shadow-2xl ring-1 ring-white/10">
          <span className="leading-snug">{toastMessage}</span>
          <button type="button" aria-label="Dismiss" onClick={() => toast('')} className="grid h-7 w-7 shrink-0 place-items-center rounded-full hover:bg-white/10">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}
