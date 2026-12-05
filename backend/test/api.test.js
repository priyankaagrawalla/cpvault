/**
 * End-to-end API tests. Needs a disposable Postgres:
 *
 *   docker run -d --rm --name cpvault-test-pg -e POSTGRES_PASSWORD=postgres \
 *     -e POSTGRES_DB=cpvault -p 55432:5432 postgres:16-alpine
 *   TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:55432/cpvault npm test
 *
 * Skipped when TEST_DATABASE_URL is not set, so it never touches a real database.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DB = process.env.TEST_DATABASE_URL;
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3999;
const BASE = `http://localhost:${PORT}/api`;
const env = {
  ...process.env,
  DATABASE_URL: DB,
  PORT: String(PORT),
  JWT_SECRET: 'test-secret',
  NODE_ENV: 'test',
  SERVE_FRONTEND: 'false',
  DOTENV_CONFIG_PATH: '/dev/null',
};

let server;
const skip = !DB && 'set TEST_DATABASE_URL to run API tests';

async function call(method, url, { token, body } = {}) {
  const res = await fetch(BASE + url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

before(async () => {
  if (skip) return;
  execFileSync('node', ['src/db/init.js'], { cwd: root, env, stdio: 'ignore' });
  server = spawn('node', ['src/index.js'], { cwd: root, env, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`${BASE}/health`)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
});

after(() => server?.kill());

const uniq = Date.now().toString(36);
const user = { email: `u${uniq}@test.dev`, username: `u${uniq}`, password: 'correct-horse-1' };
let token;

test('register, login, me', { skip }, async () => {
  let r = await call('POST', '/auth/register', { body: user });
  assert.equal(r.status, 201);
  assert.ok(r.body.token);

  r = await call('POST', '/auth/register', { body: user });
  assert.equal(r.status, 409, 'duplicate registration rejected');

  r = await call('POST', '/auth/login', { body: { email: user.email, password: 'wrong-password' } });
  assert.equal(r.status, 401);

  r = await call('POST', '/auth/login', { body: { email: user.email.toUpperCase(), password: user.password } });
  assert.equal(r.status, 200);
  token = r.body.token;

  r = await call('GET', '/auth/me', { token });
  assert.equal(r.body.user.username, user.username);
  assert.equal(r.body.user.role, 'user');
});

test('registration input is validated', { skip }, async () => {
  for (const body of [
    { ...user, email: 'not-an-email' },
    { ...user, username: 'a b' },
    { ...user, password: 'short' },
    { ...user, password: 'x'.repeat(73) },
  ]) {
    assert.equal((await call('POST', '/auth/register', { body })).status, 400, JSON.stringify(body).slice(0, 60));
  }
});

test('auth is required and bad tokens are rejected', { skip }, async () => {
  assert.equal((await call('GET', '/data')).status, 401);
  assert.equal((await call('GET', '/data', { token: 'garbage' })).status, 401);
});

test('full state save/load round trip', { skip }, async () => {
  const problems = Array.from({ length: 300 }, (_, i) => ({
    id: `p${i}`,
    name: `Problem ${i}`,
    platform: i % 2 ? 'Codeforces' : 'LeetCode',
    rating: String(800 + i),
    tags: ['dp', 'greedy'],
    classification: i % 3 === 0 ? 'resolve' : null,
    date: '2026-06-01T10:00:00Z',
  }));
  const t0 = Date.now();
  const r = await call('PUT', '/data', {
    token,
    body: {
      problems,
      notes: [{ id: 'n1', title: 'Segment trees', topic: 'DS', content: '# lazy propagation' }],
      upsolveProblems: [{ id: 'u1', name: 'Hard one', platform: 'AtCoder', status: 'unsolved' }],
      revisionProblems: [{ id: 'p0', revisionStatus: 'pending' }, { id: 'p3', revisionStatus: 'done' }],
      revisionGeneratedAt: new Date().toISOString(),
      contestPerformances: [
        { id: 'cp1', contestName: 'Round 1', platform: 'Codeforces', date: '2026-06-01', solvedLive: 3, problems: [] },
      ],
      handles: { codeforces: 'tourist', leetcode: 'lee215', atcoder: 'tourist' },
      prefs: { theme: 'dark' },
    },
  });
  assert.equal(r.status, 200);
  assert.ok(Date.now() - t0 < 5000, 'bulk save of 300 problems is fast');
  assert.equal(r.body.problems.length, 300);
  assert.equal(r.body.notes[0].title, 'Segment trees');
  assert.equal(r.body.revisionProblems.length, 2);
  assert.equal(r.body.contestPerformances[0].solvedLive, 3);
  assert.equal(r.body.prefs.theme, 'dark');
});

test('handle updates are partial', { skip }, async () => {
  await call('PUT', '/handles', { token, body: { cses: 'me_cses', codechef: 'chef' } });
  const r = await call('PUT', '/handles', { token, body: { codeforces: 'newcf' } });
  assert.equal(r.body.codeforces, 'newcf');
  assert.equal(r.body.cses, 'me_cses', 'cses handle survives an update that omits it');
  assert.equal(r.body.codechef, 'chef');
  assert.equal(r.body.leetcode, 'lee215');
});

test('problem CRUD with validation', { skip }, async () => {
  let r = await call('POST', '/problems', { token, body: { platform: 'Codeforces' } });
  assert.equal(r.status, 400);
  r = await call('POST', '/problems', { token, body: { id: 'x1', name: 'Two Sum', platform: 'LeetCode', tags: ['hash'] } });
  assert.equal(r.status, 201);
  r = await call('PUT', '/problems/x1', { token, body: { name: 'Two Sum II', platform: 'LeetCode' } });
  assert.equal(r.body.name, 'Two Sum II');
  r = await call('DELETE', '/problems/x1', { token });
  assert.equal(r.status, 200);
  r = await call('DELETE', '/problems/x1', { token });
  assert.equal(r.status, 404);
});

test('revision item update and analytics', { skip }, async () => {
  let r = await call('PATCH', '/revision/items/p0', { token, body: { revisionStatus: 'bogus' } });
  assert.equal(r.status, 400);
  r = await call('PATCH', '/revision/items/p0', { token, body: { revisionStatus: 'done' } });
  assert.equal(r.status, 200);
  r = await call('GET', '/contests/analytics', { token });
  assert.equal(r.status, 200);
});

test('admin routes are role-protected', { skip }, async () => {
  assert.equal((await call('GET', '/admin/users', { token })).status, 403);
  execFileSync('node', ['scripts/make-admin.js', user.email], { cwd: root, env, stdio: 'ignore' });
  const r = await call('GET', '/admin/users', { token });
  assert.equal(r.status, 200);
  assert.ok(r.body.some((u) => u.email === user.email));
  assert.equal((await call('GET', '/admin/users/not-a-uuid', { token })).status, 400);
  const me = r.body.find((u) => u.email === user.email);
  assert.equal((await call('PATCH', `/admin/users/${me.id}/role`, { token, body: { role: 'user' } })).status, 400);
});

test('password reset flow (dev mode returns the token)', { skip }, async () => {
  let r = await call('POST', '/auth/forgot-password', { body: { email: user.email } });
  assert.equal(r.status, 200);
  assert.ok(r.body.devToken);
  r = await call('POST', '/auth/reset-password', { body: { token: r.body.devToken, password: 'new-password-9' } });
  assert.equal(r.status, 200);
  r = await call('POST', '/auth/login', { body: { email: user.email, password: 'new-password-9' } });
  assert.equal(r.status, 200);
});

test('malformed JSON and unknown routes', { skip }, async () => {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{bad json',
  });
  assert.equal(res.status, 400);
  assert.equal((await call('GET', '/nope')).status, 404);
});
