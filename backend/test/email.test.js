import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const KEYS = ['BREVO_API_KEY', 'RESEND_API_KEY', 'SMTP_HOST', 'EMAIL_FROM', 'SMTP_FROM'];
let saved;
let realFetch;
let calls;

beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  KEYS.forEach((k) => delete process.env[k]);
  realFetch = globalThis.fetch;
  calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push({ url, opts, body: JSON.parse(opts.body) });
    return new Response('{}', { status: 201 });
  };
});

afterEach(() => {
  KEYS.forEach((k) => (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k])));
  globalThis.fetch = realFetch;
});

const email = await import('../src/services/email.js');

test('not configured: nothing is sent', async () => {
  assert.equal(email.isEmailConfigured(), false);
  assert.equal(await email.sendContestEmail('a@b.dev', []), false);
  assert.equal(calls.length, 0);
});

test('Brevo: sends the digest over HTTPS with parsed sender', async () => {
  process.env.BREVO_API_KEY = 'k';
  process.env.EMAIL_FROM = 'CP Vault <me@example.com>';
  assert.equal(email.emailProvider(), 'brevo');
  const ok = await email.sendContestEmail(
    'user@example.com',
    [{ name: 'ABC 500', platform: 'AtCoder', date: '2026-12-12T12:00:00Z', duration: 100, url: 'https://atcoder.jp/contests/abc500' }],
    { appUrl: 'https://app.dev' }
  );
  assert.equal(ok, true);
  assert.equal(calls[0].url, 'https://api.brevo.com/v3/smtp/email');
  assert.equal(calls[0].opts.headers['api-key'], 'k');
  assert.deepEqual(calls[0].body.sender, { name: 'CP Vault', email: 'me@example.com' });
  assert.equal(calls[0].body.to[0].email, 'user@example.com');
  assert.match(calls[0].body.htmlContent, /ABC 500/);
  assert.match(calls[0].body.htmlContent, /https:\/\/app\.dev/);
});

test('Resend: used when only RESEND_API_KEY is set', async () => {
  process.env.RESEND_API_KEY = 'r';
  process.env.EMAIL_FROM = 'noreply@example.com';
  await email.sendContestEmail('user@example.com', [
    { name: 'Round <1>', platform: 'Codeforces', date: '2026-12-10T14:35:00Z', duration: 120, url: 'https://codeforces.com' },
  ]);
  assert.equal(calls[0].url, 'https://api.resend.com/emails');
  assert.match(calls[0].body.html, /Round &lt;1&gt;/, 'contest names are HTML-escaped');
  assert.match(calls[0].body.subject, /1 upcoming contest$/);
});

test('provider errors are surfaced', async () => {
  process.env.BREVO_API_KEY = 'bad';
  process.env.EMAIL_FROM = 'me@example.com';
  globalThis.fetch = async () => new Response('{"message":"unauthorized"}', { status: 401 });
  await assert.rejects(email.sendContestEmail('u@example.com', []), /Brevo 401/);
});
