import { AuthServiceError } from './errors';

interface Widget {
  render(element: HTMLElement, options: {
    sitekey: string;
    action: string;
    callback: (token: string) => void;
    'error-callback': () => void;
    'expired-callback': () => void;
  }): string;
  remove(id: string): void;
}

let loading: Promise<Widget> | undefined;

function loadWidget() {
  if (!loading) {
    loading = new Promise<Widget>((resolve, reject) => {
      const script = document.createElement('script');
      const fail = () => {
        clearTimeout(timer);
        script.remove();
        loading = undefined;
        reject(new AuthServiceError('CHALLENGE_FAILED', 'Could not load verification. Please try again.'));
      };
      const timer = window.setTimeout(fail, 12000);
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.onload = () => {
        clearTimeout(timer);
        const widget = (window as Window & { turnstile?: Widget }).turnstile;
        if (widget) resolve(widget);
        else fail();
      };
      script.onerror = fail;
      document.head.append(script);
    });
  }
  return loading;
}

// Request a new single-use token only on submit. Never persist the response.
export async function challengeOptions(siteKey?: string | null) {
  if (!siteKey) return undefined;
  const widget = await loadWidget();
  const dialog = document.createElement('dialog');
  dialog.className = 'm-auto rounded-2xl p-4 shadow-xl backdrop:bg-slate-950/60';
  dialog.setAttribute('aria-label', 'Verify you are human');
  const box = document.createElement('div');
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'mt-3 text-sm font-semibold text-emerald-700';
  cancel.textContent = 'Cancel verification';
  dialog.append(box, cancel);
  dialog.onkeydown = event => { if (event.key === 'Escape') event.stopPropagation(); };
  document.body.append(dialog);
  let id: string | undefined;
  let timer: number | undefined;
  try {
    dialog.showModal();
    const token = await new Promise<string>((resolve, reject) => {
      const fail = () => reject(new AuthServiceError('CHALLENGE_FAILED', 'Verification was incomplete. Please try again.'));
      dialog.oncancel = cancel.onclick = fail;
      timer = window.setTimeout(fail, 120000);
      id = widget.render(box, {
        sitekey: siteKey, action: 'auth', callback: resolve,
        'error-callback': fail, 'expired-callback': fail,
      });
    });
    return { headers: { 'X-Turnstile-Token': token } };
  } finally {
    clearTimeout(timer);
    dialog.close();
    dialog.remove();
    if (id) widget.remove(id);
  }
}
