import { RotateCcw, WifiOff } from 'lucide-react';
import { useData } from '../../context/DataContext';

/** Shown only when the directory could not be loaded: says so plainly and offers a retry. */
export function DataNotice() {
  const { error, refresh } = useData();
  if (!error) return null;
  return (
    <div role="alert" className="surface-dark fixed bottom-5 left-4 z-[80] flex max-w-sm items-start gap-3 rounded-2xl bg-ink-900 p-4 text-sm text-ivory shadow-2xl ring-1 ring-white/10">
      <WifiOff className="mt-0.5 h-5 w-5 shrink-0 text-brass-300" aria-hidden="true" />
      <div>
        <p className="font-semibold">Listings could not be loaded</p>
        <p className="mt-0.5 text-ivory/70">Check your connection. What you see may be out of date.</p>
        <button type="button" onClick={() => void refresh()} className="mt-2 inline-flex items-center gap-1.5 font-semibold text-brass-200 hover:text-brass-100">
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          Try again
        </button>
      </div>
    </div>
  );
}
