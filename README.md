# CP Vault

[![CI](https://github.com/priyankaagrawalla/cpvault/actions/workflows/ci.yml/badge.svg)](https://github.com/priyankaagrawalla/cpvault/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)
![Express](https://img.shields.io/badge/Express-5-000000?logo=express)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)

A full-stack platform for tracking competitive programming progress across **Codeforces, LeetCode and AtCoder**: problem management, spaced-repetition revision, notes, contest tracking and upsolve queues, with per-user accounts.

**Stack:** JavaScript · Node.js · Express 5 · PostgreSQL · JWT · bcrypt · Vite

**Contents:** [Features](#features) · [Architecture](#architecture) · [Quick start](#quick-start-local) · [Deployment](#deployment) · [API](#api) · [Security](#security) · [Known limitations](#known-limitations)

---

## Features

**Problems**
- One-click sync of solved problems from **Codeforces** (full history), **AtCoder** (full history) and **LeetCode** (recent accepted submissions), with ratings/difficulty and tags. Duplicates are skipped.
- Add problems manually with code, mistakes, key concept, attempts and time taken. Version history of solutions.
- Tag Explorer, search, and classification into **Re-Solve** / **Confident**.

**Revision**
- Spaced-repetition scheduling: problems come back after growing intervals, and a failed attempt resets the schedule.
- Generated revision sessions with completion history.

**Contests**
- Upcoming contests from **Codeforces, AtCoder, CodeChef and LeetCode**, with countdowns, a calendar view, browser reminders and `.ics` export.
- Log contest results (solved live vs. upsolved). Unsolved problems go to the **Upsolve** queue.
- Contest analytics: upsolve rate, per-platform breakdown, rating history.

**Notes and analysis**
- Markdown notes by topic, linkable to problems.
- Dashboard with goals, activity heatmap, period comparison and practice recommendations.

**Accounts and admin**
- Register / login with **JWT**, passwords hashed with **bcrypt**. See [Security](#security).
- Password reset by email (Brevo or Resend HTTPS API, or SMTP), and an opt-in email digest of upcoming contests.
- Expired sessions return the user to the sign-in screen automatically.
- **Role-based admin**: admins can list users, view per-user stats and promote or demote users.
- Import of the legacy single-file `localStorage` version (`cpvault_v4`).

---

## Architecture

```
frontend/  Vite single-page app (vanilla JS)
  index.html          UI + page logic
  src/api.js          API client (JWT in localStorage, auto sign-out on 401)
  src/bootstrap.js    auth screens, session handling
  src/features-v2.js  goals, revision scheduling, analytics widgets

backend/   Express 5 REST API
  src/routes/         auth, data, problems, notes, revision, contests,
                      upsolve, handles, profile, admin, notifications, external
  src/services/       userData (bulk state save/load), contestAnalytics,
                      externalPlatforms (CF / AtCoder / CodeChef / LeetCode),
                      passwordReset, email
  src/db/             schema.sql + idempotent migrations (applied on every start)
  test/               end-to-end API tests (node:test)
```

**Third-party data is fetched by the backend.** LeetCode's GraphQL API and CodeChef block browser requests (CORS), and the public proxies the app used to rely on are no longer reliable. The `/api/external/*` endpoints call those sites from the server and cache the results (contests for 15 minutes). If one site is down, contests from the others still load. Codeforces is still called directly from the browser.

**Saving is bulk.** The client saves its whole state in one request. The server writes each table in a single `INSERT … SELECT FROM jsonb_to_recordset(...)` inside a transaction, so saving thousands of problems takes one query per table, not one query per row.

---

## Quick start (local)

Requires **Node 20+** and **Docker** (or your own PostgreSQL).

```bash
# 1. Database
docker compose up -d postgres

# 2. Backend
cp backend/.env.example backend/.env
npm install --prefix backend
npm run db:init            # creates tables + runs migrations
npm run dev:api            # http://localhost:3001

# 3. Frontend (second terminal)
npm install --prefix frontend
npm run dev:web            # http://localhost:5173, proxies /api to :3001
```

**Single-process mode** (the API serves the built frontend):

```bash
npm start                  # builds frontend, then serves everything on http://localhost:3001
```

`scripts/check-setup.sh` checks that Node, dependencies and Postgres are ready.

### Make yourself an admin

Register in the app, then:

```bash
npm run make-admin --prefix backend -- you@example.com
```

### Run the tests

The tests start the API against a **disposable** database. They are skipped unless `TEST_DATABASE_URL` is set, so they never touch a real database.

```bash
docker run -d --rm --name cpvault-test-pg -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=cpvault -p 55432:5432 postgres:16-alpine
TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:55432/cpvault npm test
```

GitHub Actions runs the same suite on every push (`.github/workflows/ci.yml`).

---

## Deployment

### Option A: one Render service + Neon (recommended)

1. Create a free Postgres database on [Neon](https://neon.tech) and copy the **pooled** connection string (`...-pooler.neon.tech/...?sslmode=require`).
2. On [Render](https://render.com), choose **New → Blueprint** and select this repo. `render.yaml` creates one web service that builds the frontend and serves it from the API.
3. In the service's environment, set `DATABASE_URL` to the Neon string and `FRONTEND_URL` to the service URL. `JWT_SECRET` is generated for you.
4. Deploy. The schema and migrations are applied automatically on every start.

> Render's own free Postgres is deleted after 30 days, so this setup uses Neon instead.

### Option B: frontend on Vercel, API on Render

- **Vercel:** root directory `frontend`, env `VITE_API_URL=https://<your-api>.onrender.com/api`. `vercel.json` already rewrites routes for the SPA.
- **Render:** set `SERVE_FRONTEND=false` and `CORS_ORIGIN=https://<your-app>.vercel.app`.

### Email (password reset and contest digests)

Render's free tier **blocks outbound SMTP** (ports 25/465/587), so Gmail SMTP won't work there. Use an email API, which works over HTTPS:

1. Create a free [Brevo](https://www.brevo.com) account (300 emails/day). Under **Senders, Domains & Dedicated IPs → Senders**, add and verify the address you'll send from (for example your Gmail). No domain is needed.
2. Under **SMTP & API → API Keys**, create an API key.
3. On Render, set:
   - `BREVO_API_KEY`: the key
   - `EMAIL_FROM`: `CP Vault <the-verified-address@gmail.com>`
   - `FRONTEND_URL`: the site users open, for example `https://your-app.vercel.app`. Reset links point here.

[Resend](https://resend.com) also works (`RESEND_API_KEY`), but it needs a verified domain before it can email anyone other than you. SMTP settings are still supported on hosts that allow them.

If email isn't configured in production, "Forgot password" says so instead of pretending a link was sent. In local development the reset link is shown on screen.

### Keeping the free Render service awake

Free Render services sleep after 15 minutes without traffic, and the next visit waits 30–60 s while the service boots. The app shows a "waking up the server" message during that wait. To avoid it:

- **UptimeRobot:** create an **HTTP(s)** monitor for `https://<your-api>.onrender.com/api/health` with a **5-minute** interval. Point it at the **Render** URL, not the Vercel one: Vercel never sleeps, so pinging it doesn't wake Render.
- **Backup with GitHub Actions:** `.github/workflows/keep-alive.yml` pings the same URL every 10 minutes. To enable it, add a repository variable `RENDER_URL` = `https://<your-api>.onrender.com` (**Settings → Secrets and variables → Actions → Variables**).

One always-on free service uses about 744 of Render's 750 free hours a month, so keeping one service awake fits within the free tier.

### Environment variables

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | yes | PostgreSQL connection string. SSL is enabled automatically for Neon / `sslmode=require` |
| `JWT_SECRET` | in production | Token signing secret. The server will not start in production without it |
| `JWT_EXPIRES_IN` | no | Token lifetime (default `7d`) |
| `PORT` | no | Default `3001` |
| `CORS_ORIGIN` | split deploy | Allowed frontend origin(s), comma-separated |
| `SERVE_FRONTEND` | no | Set to `false` to disable serving `frontend/dist` |
| `FRONTEND_URL` | for email | Base URL used in email links (falls back to `CORS_ORIGIN`, then Render's own URL) |
| `BREVO_API_KEY` or `RESEND_API_KEY` | for email | HTTPS email provider (works on Render free) |
| `EMAIL_FROM` | for email | Sender, e.g. `CP Vault <you@gmail.com>`. Must be verified with the provider |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE` | no | SMTP alternative (blocked on Render's free tier) |
| `NOTIFY_CRON_SECRET` | no | Enables `POST /api/notifications/cron/contest-reminders` (header `x-cron-secret`) |

---

## API

All routes are under `/api`. Every route except auth and health needs `Authorization: Bearer <token>`.

| Method | Path | Description |
|---|---|---|
| POST | `/auth/register` | Create account → JWT |
| POST | `/auth/login` | Login → JWT |
| POST | `/auth/logout` | Logout (client discards token) |
| GET | `/auth/me` | Current user |
| POST | `/auth/forgot-password` | Email a reset link |
| POST | `/auth/reset-password` | Set a new password with a reset token |
| GET / PUT | `/data` | Load / save full app state (transactional, bulk) |
| POST | `/data/import-local` | Import legacy `cpvault_v4` JSON |
| GET / PUT | `/profile` | Display name |
| GET / PUT | `/handles` | Platform handles (partial updates) |
| GET / POST | `/problems` | List / create problems |
| PUT / DELETE | `/problems/:id` | Update / delete a problem |
| GET / POST | `/notes` | List / create notes |
| PUT / DELETE | `/notes/:id` | Update / delete a note |
| GET | `/revision` | Current revision session + history |
| POST | `/revision/generate` | Start a revision session |
| PATCH | `/revision/items/:id` | Mark a revision item pending / done |
| GET / PUT | `/contests` | Tracked contests |
| GET | `/contests/analytics` | Contest performance summary |
| GET / POST | `/contests/history` | Past contests |
| GET / POST | `/upsolve` | Upsolve queue |
| PATCH / DELETE | `/upsolve/:id` | Update / remove an upsolve item |
| GET | `/external/contests` | Upcoming contests (CF, AtCoder, CodeChef, LeetCode) |
| GET | `/external/leetcode/:handle/solved` | Recent LeetCode ACs with difficulty + tags |
| GET | `/external/leetcode/:handle/profile` | LeetCode contest rating and solve counts |
| GET | `/external/atcoder/:handle/solved` | All AtCoder ACs with estimated difficulty |
| POST | `/notifications/contest-reminders` | Email yourself a digest of contests in the next 3 days |
| POST | `/notifications/cron/contest-reminders` | Cron: digest to all opted-in users |
| GET | `/admin/users` | Admin: list users with stats |
| GET | `/admin/users/:id` | Admin: user detail |
| PATCH | `/admin/users/:id/role` | Admin: promote / demote a user |
| GET | `/health` | Health check |

### Database

Main tables: `users`, `profiles`, `platform_handles`, `user_settings`, `problems`, `notes`, `revision_sessions`, `revision_items`, `revision_history`, `user_contests`, `contest_history`, `contest_performances`, `upsolve_problems`, `password_reset_tokens`. Every user-owned table references `users(id) ON DELETE CASCADE`. See [`backend/src/db/schema.sql`](backend/src/db/schema.sql) and [`backend/src/db/migrations/`](backend/src/db/migrations/).

---

## Security

- Passwords are hashed with **bcrypt** (12 rounds). Signup checks email format, username format and password length (8–72 characters; bcrypt ignores anything past 72 bytes).
- **JWT** bearer tokens with a configurable lifetime. The server will not start in production without `JWT_SECRET`.
- Login, register and password-reset endpoints are **rate-limited** per IP.
- Password-reset tokens are random 256-bit values. Only their SHA-256 hash is stored, and they expire after 1 hour. The forgot-password response is the same whether or not the email exists.
- All queries are **parameterized**. Every user-owned row is scoped by `user_id`.
- **XSS protection:** markdown notes are rendered with `marked` and sanitized with **DOMPurify**. User text is HTML-escaped. Links only allow `http(s)` URLs and open with `rel="noopener"`.
- Front-end libraries (marked, DOMPurify, Tabler icons) are bundled from npm with locked versions, not loaded from `@latest` CDN URLs. `npm audit` reports no known vulnerabilities.

---

## Known limitations

- **LeetCode** only exposes your ~20 most recent accepted submissions publicly, so each sync adds your latest solves. Add older problems manually. Tags for problems from very recent contests are hidden by LeetCode for a while.
- The rate limiter and the external-data cache are in memory, which is fine for a single instance.
