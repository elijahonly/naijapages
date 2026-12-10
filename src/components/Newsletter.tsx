import { CheckCircle2, Loader2 } from 'lucide-react';
import React, { useId, useState } from 'react';
import { friendlyError, logError } from '../lib/errors';
import { cooldownRemaining, startCooldown } from '../lib/security';
import { ValidationError, subscribeNewsletter } from '../services/content';

/**
 * Email sign-up. The honeypot and the client-side cooldown are unchanged. The copy only promises what the system does:
 * it stores the address, and an admin can remove it on request.
 */
export const Newsletter: React.FC = () => {
  const id = useId();
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [honeypot, setHoneypot] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    // Hidden "website" field: real visitors never see or fill it, bots usually do.
    if (honeypot) {
      setSubscribed(true);
      return;
    }
    if (cooldownRemaining('newsletter', 15_000) > 0) {
      setError('Please wait a few seconds before trying again.');
      return;
    }

    setLoading(true);
    try {
      await subscribeNewsletter(email, 'homepage_banner');
      startCooldown('newsletter');
      setSubscribed(true);
      setEmail('');
    } catch (err) {
      logError('newsletter subscribe', err);
      setError(err instanceof ValidationError ? err.message : friendlyError(err, 'Subscription temporarily unavailable. Please try again shortly.'));
    } finally {
      setLoading(false);
    }
  };

  if (subscribed) {
    return (
      <div role="status" className="flex items-start gap-3 rounded-2xl bg-white/[0.07] p-5 ring-1 ring-inset ring-white/10">
        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-jade-300" aria-hidden="true" />
        <div>
          <p className="font-semibold text-ivory">You are on the list. E kaabo!</p>
          <p className="mt-1 text-sm text-ivory/70">We will email you about new places and features on NaijaPages.</p>
          <button type="button" onClick={() => setSubscribed(false)} className="mt-3 text-sm font-semibold text-brass-200 underline decoration-brass-200/40 underline-offset-4 hover:decoration-brass-200">
            Add another email
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      {/* Anti-bot trap: hidden from people and screen readers */}
      <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" value={honeypot} onChange={(e) => setHoneypot(e.target.value)} className="absolute -left-[9999px] h-0 w-0 opacity-0" />
      <label htmlFor={id} className="text-sm font-semibold text-ivory">
        Get updates from NaijaPages
      </label>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        <input
          id={id}
          type="email"
          inputMode="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-err` : `${id}-hint`}
          className="h-12 w-full min-w-0 rounded-full bg-white/[0.08] sm:flex-1 px-5 text-base text-ivory ring-1 ring-inset ring-white/15 outline-none placeholder:text-ivory/40 focus:ring-2 focus:ring-brass-400"
        />
        <button type="submit" disabled={loading} className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-full bg-ivory px-6 text-sm font-semibold text-ink-950 transition hover:bg-white disabled:opacity-60">
          {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          Subscribe
        </button>
      </div>
      {error ? (
        <p id={`${id}-err`} role="alert" className="mt-2 text-sm text-rose-300">
          {error}
        </p>
      ) : (
        <p id={`${id}-hint`} className="mt-2 text-[13px] text-ivory/55">
          We only use your address for NaijaPages updates. To be removed, tell us on the Contact page.
        </p>
      )}
    </form>
  );
};
