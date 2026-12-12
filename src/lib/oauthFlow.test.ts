import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGoogleCallbackUrls,
  describeOAuthError,
  isValidOAuthPopupMessage,
  OAUTH_POPUP_MESSAGE_TYPE,
  parseAuthCallbackSearch,
} from './oauthFlow';

test('buildGoogleCallbackUrls preserves path, non-auth query params, and hash for top-level redirects', () => {
  const urls = buildGoogleCallbackUrls(
    'https://naijapages.com.ng',
    '/explore',
    '?q=lagos&auth=oauth-error&error=access_denied',
    '#results',
    false,
  );

  assert.equal(urls.callbackURL, 'https://naijapages.com.ng/explore?q=lagos&auth=google-signin#results');
  assert.equal(urls.newUserCallbackURL, 'https://naijapages.com.ng/explore?q=lagos&auth=google-welcome#results');
  assert.equal(urls.errorCallbackURL, 'https://naijapages.com.ng/explore?q=lagos&auth=oauth-error#results');
});

test('buildGoogleCallbackUrls preserves admin hash route in top-level mode', () => {
  const urls = buildGoogleCallbackUrls('https://naijapages.com.ng/', '/', '', '#/admin/businesses', false);

  assert.equal(urls.callbackURL, 'https://naijapages.com.ng/?auth=google-signin#/admin/businesses');
  assert.equal(urls.newUserCallbackURL, 'https://naijapages.com.ng/?auth=google-welcome#/admin/businesses');
  assert.equal(urls.errorCallbackURL, 'https://naijapages.com.ng/?auth=oauth-error#/admin/businesses');
});

test('buildGoogleCallbackUrls targets /api/auth/popup-complete when running in iframe popup mode', () => {
  const urls = buildGoogleCallbackUrls(
    'https://ais-dev-demo.europe-west2.run.app/',
    '/explore',
    '?q=abuja',
    '',
    true,
  );

  assert.equal(urls.callbackURL, 'https://ais-dev-demo.europe-west2.run.app/api/auth/popup-complete');
  assert.equal(urls.newUserCallbackURL, 'https://ais-dev-demo.europe-west2.run.app/api/auth/popup-complete?newUser=1');
  assert.equal(
    urls.errorCallbackURL,
    'https://ais-dev-demo.europe-west2.run.app/api/auth/popup-complete?auth=oauth-error',
  );
});

test('parseAuthCallbackSearch handles Google welcome, sign-in, and OAuth errors (with or without error code)', () => {
  const welcome = parseAuthCallbackSearch('?q=food&auth=google-welcome');
  assert.deepEqual(welcome, { kind: 'google-welcome', cleanedSearch: 'q=food' });

  const signin = parseAuthCallbackSearch('?auth=google-signin');
  assert.deepEqual(signin, { kind: 'google-signin', cleanedSearch: '' });

  const errWithCode = parseAuthCallbackSearch('?auth=oauth-error&error=access_denied&q=tech');
  assert.deepEqual(errWithCode, { kind: 'oauth-error', error: 'access_denied', cleanedSearch: 'q=tech' });

  const errWithoutCode = parseAuthCallbackSearch('?auth=oauth-error');
  assert.deepEqual(errWithoutCode, { kind: 'oauth-error', error: null, cleanedSearch: '' });

  const welcomeWithError = parseAuthCallbackSearch('?auth=google-welcome&error=account_not_linked');
  assert.deepEqual(welcomeWithError, {
    kind: 'oauth-error',
    error: 'account_not_linked',
    cleanedSearch: '',
  });
});

test('describeOAuthError returns specific friendly messages for known Google/Better Auth codes', () => {
  assert.match(describeOAuthError('access_denied'), /cancelled/i);
  assert.match(describeOAuthError('account_not_linked'), /unverified/i);
  assert.match(describeOAuthError('state_mismatch'), /expired/i);
  assert.match(describeOAuthError('popup_blocked'), /blocked/i);
  assert.match(describeOAuthError(null), /could not complete/i);
});

test('isValidOAuthPopupMessage enforces strict same-origin and payload schema', () => {
  const valid = { type: OAUTH_POPUP_MESSAGE_TYPE, ok: true, newUser: true };
  assert.equal(isValidOAuthPopupMessage('https://naijapages.com.ng', 'https://naijapages.com.ng', valid), true);
  assert.equal(isValidOAuthPopupMessage('https://evil.example', 'https://naijapages.com.ng', valid), false);
  assert.equal(isValidOAuthPopupMessage('https://naijapages.com.ng', 'https://naijapages.com.ng', { type: 'OTHER', ok: true }), false);
  assert.equal(isValidOAuthPopupMessage('https://naijapages.com.ng', 'https://naijapages.com.ng', { type: OAUTH_POPUP_MESSAGE_TYPE, ok: 'yes' }), false);
  assert.equal(isValidOAuthPopupMessage('https://naijapages.com.ng', 'https://naijapages.com.ng', null), false);
});
