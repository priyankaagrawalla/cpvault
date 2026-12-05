/**
 * Server-side access to third-party competitive programming sites.
 *
 * Browsers can't call most of these directly (CORS / Cloudflare), and the
 * public proxies the app used to depend on (allorigins, alfa-leetcode-api)
 * are unreliable or gone. Fetching them here keeps the frontend working.
 */

const UA = 'Mozilla/5.0 (compatible; CPVault/1.0; +https://github.com/priyankaagrawalla/cpvault)';
const TIMEOUT_MS = 15000;

const cache = new Map();

async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  const value = await fn();
  cache.set(key, { value, expires: Date.now() + ttlMs });
  return value;
}

async function fetchWithTimeout(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: { 'User-Agent': UA, ...(options.headers || {}) },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    const err = new Error(`${new URL(url).host} responded ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res;
}

const fetchJson = async (url, options) => (await fetchWithTimeout(url, options)).json();
const fetchText = async (url, options) => (await fetchWithTimeout(url, options)).text();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ----------------------------- Upcoming contests ---------------------------- */

async function codeforcesContests() {
  const data = await fetchJson('https://codeforces.com/api/contest.list?gym=false');
  if (data.status !== 'OK') throw new Error(data.comment || 'Codeforces API error');
  const now = Date.now();
  return data.result
    .filter((c) => c.phase === 'BEFORE' && c.startTimeSeconds * 1000 > now)
    .map((c) => ({
      id: `cf-${c.id}`,
      externalId: String(c.id),
      name: c.name,
      platform: 'Codeforces',
      date: new Date(c.startTimeSeconds * 1000).toISOString(),
      duration: Math.max(1, Math.round((c.durationSeconds || 7200) / 60)),
      url: `https://codeforces.com/contests/${c.id}`,
      source: 'auto',
    }));
}

/** AtCoder has no official API and kenkoooo only lists past contests, so read the upcoming table. */
async function atcoderContests() {
  const html = await fetchText('https://atcoder.jp/contests/?lang=en');
  const start = html.indexOf('id="contest-table-upcoming"');
  if (start === -1) return [];
  const end = html.indexOf('</tbody>', start);
  const section = html.slice(start, end === -1 ? undefined : end);
  const rows = section.split('<tr>').slice(1);
  const now = Date.now();
  const out = [];
  for (const row of rows) {
    const time = row.match(/<time[^>]*>([^<]+)<\/time>/);
    const link = row.match(/<a href="\/contests\/([^"]+)">([^<]+)<\/a>/);
    const dur = row.match(/<td class="text-center">(\d+):(\d{2})<\/td>/);
    if (!time || !link) continue;
    // "2026-12-05 21:00:00+0900" -> ISO
    const iso = time[1].trim().replace(' ', 'T').replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
    const startMs = Date.parse(iso);
    if (Number.isNaN(startMs) || startMs <= now) continue;
    out.push({
      id: `at-${link[1]}`,
      externalId: link[1],
      name: decodeEntities(link[2].trim()),
      platform: 'AtCoder',
      date: new Date(startMs).toISOString(),
      duration: dur ? parseInt(dur[1], 10) * 60 + parseInt(dur[2], 10) : 100,
      url: `https://atcoder.jp/contests/${link[1]}`,
      source: 'auto',
    });
  }
  return out;
}

async function codechefContests() {
  const data = await fetchJson(
    'https://www.codechef.com/api/list/contests/all?sort_by=START&sorting_order=asc&offset=0&mode=all'
  );
  const now = Date.now();
  return [...(data.present_contests || []), ...(data.future_contests || [])]
    .map((c) => {
      const code = c.contest_code || c.code;
      const startMs = Date.parse(c.contest_start_date_iso || c.contest_start_date);
      const endMs = Date.parse(c.contest_end_date_iso || c.contest_end_date);
      const duration = parseInt(c.contest_duration, 10) || Math.round((endMs - startMs) / 60000) || 180;
      return {
        id: `cc-${code}`,
        externalId: code,
        name: c.contest_name,
        platform: 'CodeChef',
        date: new Date(startMs).toISOString(),
        duration: Math.max(1, duration),
        url: `https://www.codechef.com/${code}`,
        source: 'auto',
        _start: startMs,
      };
    })
    .filter((c) => c.externalId && c._start > now)
    .map(({ _start, ...c }) => c);
}

async function leetcodeGraphql(query, variables = {}) {
  const data = await fetchJson('https://leetcode.com/graphql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Referer: 'https://leetcode.com' },
    body: JSON.stringify({ query, variables }),
  });
  if (data.errors?.length) {
    const err = new Error(data.errors[0].message || 'LeetCode GraphQL error');
    err.status = 404;
    throw err;
  }
  return data.data;
}

async function leetcodeContests() {
  const data = await leetcodeGraphql(
    'query { upcomingContests { title titleSlug startTime duration } }'
  );
  const now = Date.now();
  return (data.upcomingContests || [])
    .filter((c) => c.startTime * 1000 > now)
    .map((c) => ({
      id: `lc-${c.titleSlug}`,
      externalId: c.titleSlug,
      name: c.title,
      platform: 'LeetCode',
      date: new Date(c.startTime * 1000).toISOString(),
      duration: Math.max(1, Math.round((c.duration || 5400) / 60)),
      url: `https://leetcode.com/contest/${c.titleSlug}`,
      source: 'auto',
    }));
}

const CONTEST_SOURCES = {
  Codeforces: codeforcesContests,
  AtCoder: atcoderContests,
  CodeChef: codechefContests,
  LeetCode: leetcodeContests,
};

/** Returns { contests, platforms: { [name]: { ok, count, error? } } }. One failing site never hides the others. */
export function getUpcomingContests() {
  return cached('contests', 15 * 60 * 1000, async () => {
    const names = Object.keys(CONTEST_SOURCES);
    const results = await Promise.allSettled(names.map((n) => CONTEST_SOURCES[n]()));
    const contests = [];
    const platforms = {};
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') {
        contests.push(...r.value);
        platforms[names[i]] = { ok: true, count: r.value.length };
      } else {
        platforms[names[i]] = { ok: false, count: 0, error: r.reason?.message || 'failed' };
      }
    });
    contests.sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
    return { contests, platforms, fetchedAt: new Date().toISOString() };
  });
}

/* --------------------------------- LeetCode -------------------------------- */

/**
 * LeetCode only exposes the most recent ~20 accepted submissions publicly,
 * so a sync picks up recent work; older problems can be added manually.
 */
export async function getLeetCodeSolved(username) {
  return cached(`lc-solved:${username.toLowerCase()}`, 5 * 60 * 1000, async () => {
    const data = await leetcodeGraphql(
      `query ($u: String!, $l: Int!) {
        matchedUser(username: $u) { username }
        recentAcSubmissionList(username: $u, limit: $l) { title titleSlug timestamp }
      }`,
      { u: username, l: 50 }
    );
    if (!data.matchedUser) {
      const err = new Error(`LeetCode user not found: ${username}`);
      err.status = 404;
      throw err;
    }

    const seen = new Set();
    const subs = (data.recentAcSubmissionList || []).filter((s) => {
      if (seen.has(s.titleSlug)) return false;
      seen.add(s.titleSlug);
      return true;
    });

    const problems = [];
    // Small batches so we stay polite to LeetCode.
    for (let i = 0; i < subs.length; i += 5) {
      const batch = subs.slice(i, i + 5);
      const details = await Promise.allSettled(batch.map((s) => getLeetCodeQuestion(s.titleSlug)));
      batch.forEach((s, j) => {
        const q = details[j].status === 'fulfilled' ? details[j].value : null;
        problems.push({
          name: s.title,
          slug: s.titleSlug,
          platform: 'LeetCode',
          rating: q?.difficulty || '',
          tags: q?.topicTags?.map((t) => t.name) || [],
          url: `https://leetcode.com/problems/${s.titleSlug}/`,
          timestamp: parseInt(s.timestamp, 10) || null,
        });
      });
    }
    return { username: data.matchedUser.username, problems };
  });
}

function getLeetCodeQuestion(slug) {
  return cached(`lc-q:${slug}`, 24 * 3600 * 1000, async () => {
    const data = await leetcodeGraphql(
      'query ($s: String!) { question(titleSlug: $s) { difficulty topicTags { name } } }',
      { s: slug }
    );
    return data.question;
  });
}

export async function getLeetCodeProfile(username) {
  return cached(`lc-profile:${username.toLowerCase()}`, 10 * 60 * 1000, async () => {
    const data = await leetcodeGraphql(
      `query ($u: String!) {
        matchedUser(username: $u) {
          username
          profile { ranking }
          submitStatsGlobal { acSubmissionNum { difficulty count } }
        }
        userContestRanking(username: $u) { rating attendedContestsCount globalRanking topPercentage }
      }`,
      { u: username }
    );
    if (!data.matchedUser) {
      const err = new Error(`LeetCode user not found: ${username}`);
      err.status = 404;
      throw err;
    }
    const solved = {};
    for (const s of data.matchedUser.submitStatsGlobal?.acSubmissionNum || []) {
      solved[s.difficulty.toLowerCase()] = s.count;
    }
    return {
      username: data.matchedUser.username,
      ranking: data.matchedUser.profile?.ranking || null,
      contestRating: data.userContestRanking ? Math.round(data.userContestRanking.rating) : null,
      contestsAttended: data.userContestRanking?.attendedContestsCount || 0,
      globalRanking: data.userContestRanking?.globalRanking || null,
      solved,
    };
  });
}

/* --------------------------------- AtCoder --------------------------------- */

function getAtCoderProblemMeta() {
  return cached('at-problems', 12 * 3600 * 1000, async () => {
    const [problems, difficulties] = await Promise.all([
      fetchJson('https://kenkoooo.com/atcoder/resources/merged-problems.json'),
      fetchJson('https://kenkoooo.com/atcoder/resources/problem-models.json').catch(() => ({})),
    ]);
    const meta = {};
    for (const p of problems) {
      meta[p.id] = { title: p.title || p.name, point: p.point, difficulty: difficulties[p.id]?.difficulty };
    }
    return meta;
  });
}

/**
 * kenkoooo's v3 submissions API returns at most 500 rows per call and asks
 * clients to wait between requests, so page through with from_second.
 */
export async function getAtCoderSolved(user) {
  return cached(`at-solved:${user.toLowerCase()}`, 5 * 60 * 1000, async () => {
    const meta = await getAtCoderProblemMeta().catch(() => ({}));
    const accepted = new Map();
    let from = 0;
    for (let page = 0; page < 40; page++) {
      const subs = await fetchJson(
        `https://kenkoooo.com/atcoder/atcoder-api/v3/user/submissions?user=${encodeURIComponent(user)}&from_second=${from}`
      );
      if (!Array.isArray(subs) || subs.length === 0) break;
      for (const s of subs) {
        if (s.result === 'AC' && !accepted.has(s.problem_id)) accepted.set(s.problem_id, s);
      }
      if (subs.length < 500) break;
      from = subs[subs.length - 1].epoch_second + 1;
      await sleep(1000);
    }
    const problems = [...accepted.values()].map((s) => {
      const m = meta[s.problem_id] || {};
      return {
        name: m.title || s.problem_id,
        platform: 'AtCoder',
        rating: m.difficulty != null ? String(Math.max(0, Math.round(m.difficulty))) : m.point ? String(m.point) : '',
        tags: [],
        url: `https://atcoder.jp/contests/${s.contest_id}/tasks/${s.problem_id}`,
        timestamp: s.epoch_second,
      };
    });
    return { user, problems };
  });
}

function decodeEntities(s) {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}
