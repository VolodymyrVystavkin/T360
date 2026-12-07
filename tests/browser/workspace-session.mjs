import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { waitFor } from './chromium.mjs';

export function workspaceApi(page) {
  return (path, method = 'GET', payload) => page(async (path, method, payload) => {
    const token = document.cookie.split('; ').find((cookie) => cookie.startsWith('XSRF-TOKEN='));
    const response = await fetch(path, {
      method,
      headers: method === 'GET' ? undefined : {
        'Content-Type': 'application/json', 'X-XSRF-TOKEN': token?.slice('XSRF-TOKEN='.length) ?? '',
      },
      body: payload === null ? undefined : JSON.stringify(payload),
    });
    return { status: response.status, value: response.status === 204 ? null : await response.json() };
  }, path, method, payload ?? null);
}

export async function signInTestAccount({ page }, inbox, label) {
  const api = workspaceApi(page);
  assert.equal((await api('/api/auth/config')).status, 200);
  const credentials = {
    email: label + '-' + randomBytes(7).toString('hex') + '@example.com',
    password: randomBytes(24).toString('base64url') + 'Aa1!',
  };
  const registration = await api('/api/auth/register', 'POST', {
    ...credentials, first_name: 'CAD', last_name: 'Regression', confirm_password: credentials.password,
  });
  assert.equal(registration.status, 202, JSON.stringify(registration.value));
  const messageId = await waitFor('local test account verification', async () => {
    const { messages } = await (await fetch(inbox + '/api/v1/messages', { signal: AbortSignal.timeout(4000) })).json();
    return messages.find((mail) => mail.Subject === 'Verify your email for T360' &&
      mail.To?.some(({ Address }) => Address === credentials.email))?.ID;
  });
  const mail = await (await fetch(inbox + '/api/v1/message/' + messageId, { signal: AbortSignal.timeout(4000) })).json();
  const token = mail.Text.match(/[?&]token=([A-Za-z0-9_-]+)/)?.[1];
  assert.ok(token, 'Verification email contains a token');
  assert.equal((await api('/api/auth/verify-email', 'POST', { token })).status, 204);
  assert.equal((await api('/api/auth/login', 'POST', credentials)).status, 200);
  return credentials;
}
