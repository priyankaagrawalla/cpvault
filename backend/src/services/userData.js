import { pool } from '../db/pool.js';
import {
  rowToProblem,
  rowToNote,
  rowToContest,
  rowToUpsolve,
} from '../utils/serialize.js';
import { rowToPerformance } from './contestAnalytics.js';

const HANDLE_COLUMNS = {
  codeforces: 'codeforces_handle',
  leetcode: 'leetcode_handle',
  atcoder: 'atcoder_handle',
  cses: 'cses_handle',
  codechef: 'codechef_handle',
  hackerrank: 'hackerrank_handle',
};

/** Update only the handles present in `handles`, so a client that knows about 3 platforms never wipes the other 3. */
export async function updateHandles(db, userId, handles = {}) {
  const sets = [];
  const values = [userId];
  for (const [key, col] of Object.entries(HANDLE_COLUMNS)) {
    if (handles[key] === undefined) continue;
    values.push(String(handles[key] ?? '').trim() || null);
    sets.push(`${col} = $${values.length}`);
  }
  if (!sets.length) return;
  await db.query(
    `UPDATE platform_handles SET ${sets.join(', ')}, updated_at = NOW() WHERE user_id = $1`,
    values
  );
}

export function handlesFromRow(h) {
  const out = {};
  for (const [key, col] of Object.entries(HANDLE_COLUMNS)) out[key] = h?.[col] || '';
  return out;
}

const toDate = (v, fallback = new Date()) => {
  if (!v) return fallback;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? fallback : d;
};

/**
 * Insert many rows in one round trip: rows are sent as a JSON array and expanded
 * with jsonb_to_recordset. Saving 1,000 problems is one query instead of 1,000.
 */
async function bulkInsert(db, table, columns, rows) {
  if (!rows.length) return;
  const colList = columns.map(([name]) => name).join(', ');
  const recordDef = columns.map(([name, type]) => `${name} ${type}`).join(', ');
  await db.query(
    `INSERT INTO ${table} (${colList})
     SELECT ${colList} FROM jsonb_to_recordset($1::jsonb) AS x(${recordDef})`,
    [JSON.stringify(rows)]
  );
}

export async function ensureUserRows(userId, db = pool) {
  await db.query(
    `INSERT INTO profiles (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
    [userId]
  );
  await db.query(
    `INSERT INTO platform_handles (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
    [userId]
  );
  await db.query(
    `INSERT INTO user_settings (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
    [userId]
  );
}

export async function loadFullState(userId) {
  await ensureUserRows(userId);

  const baseQueries = await Promise.all([
    pool.query('SELECT * FROM profiles WHERE user_id = $1', [userId]),
    pool.query('SELECT * FROM platform_handles WHERE user_id = $1', [userId]),
    pool.query('SELECT * FROM problems WHERE user_id = $1 ORDER BY created_at DESC', [userId]),
    pool.query('SELECT * FROM notes WHERE user_id = $1 ORDER BY updated_at DESC', [userId]),
    pool.query('SELECT * FROM user_contests WHERE user_id = $1 ORDER BY contest_date ASC', [userId]),
    pool.query('SELECT * FROM user_settings WHERE user_id = $1', [userId]),
    pool.query('SELECT * FROM upsolve_problems WHERE user_id = $1 ORDER BY created_at DESC', [userId]),
    pool.query(
      `SELECT rs.* FROM revision_sessions rs
       WHERE rs.user_id = $1
       ORDER BY rs.generated_at DESC LIMIT 1`,
      [userId]
    ),
    pool.query(
      'SELECT * FROM revision_history WHERE user_id = $1 ORDER BY event_date DESC LIMIT 500',
      [userId]
    ),
    pool.query(
      'SELECT * FROM contest_history WHERE user_id = $1 ORDER BY ended_at DESC LIMIT 200',
      [userId]
    ),
  ]);

  let contestPerfRes = { rows: [] };
  try {
    contestPerfRes = await pool.query(
      'SELECT * FROM contest_performances WHERE user_id = $1 ORDER BY contest_date DESC',
      [userId]
    );
  } catch (err) {
    if (err.code !== '42P01') throw err;
  }

  const [
    profileRes,
    handlesRes,
    problemsRes,
    notesRes,
    contestsRes,
    settingsRes,
    upsolveRes,
    revisionSessionRes,
    revisionHistoryRes,
    contestHistoryRes,
  ] = baseQueries;

  let revisionProblems = [];
  let revisionGeneratedAt = null;

  const session = revisionSessionRes.rows[0];
  if (session) {
    revisionGeneratedAt = new Date(session.generated_at).toISOString();
    const itemsRes = await pool.query(
      `SELECT ri.*, p.* FROM revision_items ri
       JOIN problems p ON p.id = ri.problem_id
       WHERE ri.session_id = $1`,
      [session.id]
    );
    revisionProblems = itemsRes.rows.map((row) => ({
      ...rowToProblem(row),
      revisionStatus: row.revision_status,
    }));
  }

  const revisionHistory = revisionHistoryRes.rows.map((h) => ({
    id: h.id,
    date: new Date(h.event_date).toISOString(),
    type: h.event_type,
    problemId: h.problem_id,
    metadata: h.metadata,
  }));

  const contestHistory = contestHistoryRes.rows.map((h) => ({
    id: h.id,
    contestId: h.contest_id,
    name: h.name,
    platform: h.platform,
    date: new Date(h.contest_date).toISOString(),
    endedAt: new Date(h.ended_at).toISOString(),
    upsolveAdded: h.upsolve_added,
  }));

  const profile = profileRes.rows[0];
  const handles = handlesRes.rows[0];
  const settings = settingsRes.rows[0];

  return {
    profile: {
      displayName: profile?.display_name || '',
    },
    handles: handlesFromRow(handles),
    prefs: settings?.prefs && typeof settings.prefs === 'object' ? settings.prefs : {},
    problems: problemsRes.rows.map(rowToProblem),
    notes: notesRes.rows.map(rowToNote),
    contests: contestsRes.rows.map(rowToContest),
    upsolveProblems: upsolveRes.rows.map(rowToUpsolve),
    revisionProblems,
    revisionGeneratedAt,
    revisionHistory,
    contestHistory,
    contestPerformances: contestPerfRes.rows.map(rowToPerformance),
    contestsLastFetched: settings?.contests_last_fetched
      ? new Date(settings.contests_last_fetched).toISOString()
      : null,
    currentPage: 'dashboard',
    pendingImport: [],
    noteTopicFilter: '',
    selectedExplorerTag: null,
  };
}

export async function saveFullState(userId, data) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await ensureUserRows(userId, client);

    if (data.profile) {
      await client.query(
        `UPDATE profiles SET display_name = $2, updated_at = NOW() WHERE user_id = $1`,
        [userId, data.profile.displayName || null]
      );
    }

    if (data.handles) await updateHandles(client, userId, data.handles);

    if (data.contestsLastFetched !== undefined || data.prefs !== undefined) {
      await client.query(
        `UPDATE user_settings SET
          contests_last_fetched = COALESCE($2, contests_last_fetched),
          prefs = COALESCE($3, prefs),
          updated_at = NOW()
         WHERE user_id = $1`,
        [
          userId,
          data.contestsLastFetched ? toDate(data.contestsLastFetched, null) : null,
          data.prefs !== undefined ? JSON.stringify(data.prefs || {}) : null,
        ]
      );
    }

    if (Array.isArray(data.problems)) {
      await client.query('DELETE FROM problems WHERE user_id = $1', [userId]);
      await bulkInsert(
        client,
        'problems',
        [
          ['user_id', 'uuid'], ['client_id', 'text'], ['name', 'text'], ['platform', 'text'],
          ['url', 'text'], ['rating', 'text'], ['tags', 'jsonb'], ['attempts', 'int'],
          ['code', 'text'], ['errors', 'text'], ['concept', 'text'], ['classification', 'text'],
          ['imported', 'boolean'], ['solved_date', 'timestamptz'], ['meta', 'jsonb'],
        ],
        data.problems
          .filter((p) => p && p.name)
          .map((p) => ({
            user_id: userId,
            client_id: String(p.id ?? Date.now() + Math.random()),
            name: String(p.name).slice(0, 500),
            platform: p.platform || 'Other',
            url: p.url || '',
            rating: p.rating != null ? String(p.rating) : '',
            tags: Array.isArray(p.tags) ? p.tags : [],
            attempts: parseInt(p.attempts, 10) || 0,
            code: p.code || '',
            errors: p.errors || '',
            concept: p.concept || '',
            classification: ['resolve', 'confident'].includes(p.classification) ? p.classification : null,
            imported: !!p.imported,
            solved_date: toDate(p.date),
            meta: p.meta && typeof p.meta === 'object' ? p.meta : {},
          }))
      );
    }

    if (Array.isArray(data.notes)) {
      await client.query('DELETE FROM notes WHERE user_id = $1', [userId]);
      await bulkInsert(
        client,
        'notes',
        [
          ['user_id', 'uuid'], ['client_id', 'text'], ['title', 'text'], ['topic', 'text'],
          ['content', 'text'], ['created_at', 'timestamptz'], ['updated_at', 'timestamptz'], ['meta', 'jsonb'],
        ],
        data.notes
          .filter((n) => n)
          .map((n) => ({
            user_id: userId,
            client_id: String(n.id ?? Date.now() + Math.random()),
            title: String(n.title || 'Untitled').slice(0, 500),
            topic: n.topic || '',
            content: n.content || '',
            created_at: toDate(n.createdAt),
            updated_at: toDate(n.updatedAt),
            meta: n.meta && typeof n.meta === 'object' ? n.meta : {},
          }))
      );
    }

    if (Array.isArray(data.contests)) {
      await client.query('DELETE FROM user_contests WHERE user_id = $1', [userId]);
      const seen = new Set();
      await bulkInsert(
        client,
        'user_contests',
        [
          ['id', 'text'], ['user_id', 'uuid'], ['external_id', 'text'], ['name', 'text'],
          ['platform', 'text'], ['contest_date', 'timestamptz'], ['duration_minutes', 'int'],
          ['url', 'text'], ['source', 'text'], ['reminders', 'jsonb'], ['fired_reminders', 'jsonb'],
          ['upsolve_added', 'boolean'],
        ],
        data.contests
          .filter((c) => c && c.id != null && c.name && !seen.has(String(c.id)) && seen.add(String(c.id)))
          .map((c) => ({
            id: String(c.id),
            user_id: userId,
            external_id: c.externalId != null ? String(c.externalId) : null,
            name: c.name,
            platform: c.platform || 'Other',
            contest_date: toDate(c.date),
            duration_minutes: parseInt(c.duration, 10) || 120,
            url: c.url || '',
            source: c.source || 'auto',
            reminders: c.reminders || [],
            fired_reminders: c.firedReminders || [],
            upsolve_added: !!c.upsolveAdded,
          }))
      );
    }

    if (Array.isArray(data.upsolveProblems)) {
      await client.query('DELETE FROM upsolve_problems WHERE user_id = $1', [userId]);
      await bulkInsert(
        client,
        'upsolve_problems',
        [
          ['user_id', 'uuid'], ['client_id', 'text'], ['name', 'text'], ['platform', 'text'],
          ['contest_name', 'text'], ['contest_id', 'text'], ['tags', 'jsonb'], ['status', 'text'],
          ['url', 'text'], ['is_contest_placeholder', 'boolean'],
        ],
        data.upsolveProblems
          .filter((u) => u && u.name)
          .map((u) => ({
            user_id: userId,
            client_id: String(u.id ?? Date.now() + Math.random()),
            name: u.name,
            platform: u.platform || 'Other',
            contest_name: u.contest || '',
            contest_id: u.contestId != null ? String(u.contestId) : null,
            tags: Array.isArray(u.tags) ? u.tags : [],
            status: u.status === 'solved' ? 'solved' : 'unsolved',
            url: u.url || '',
            is_contest_placeholder: !!u.isContestPlaceholder,
          }))
      );
    }

    if (data.revisionProblems !== undefined || data.revisionGeneratedAt !== undefined) {
      // revision_items cascade from revision_sessions
      await client.query('DELETE FROM revision_sessions WHERE user_id = $1', [userId]);

      if (data.revisionGeneratedAt && Array.isArray(data.revisionProblems) && data.revisionProblems.length) {
        const { rows: sessRows } = await client.query(
          `INSERT INTO revision_sessions (user_id, generated_at) VALUES ($1, $2) RETURNING id`,
          [userId, toDate(data.revisionGeneratedAt)]
        );
        const items = data.revisionProblems.map((rp) => ({
          client_id: String(rp.id),
          status: rp.revisionStatus === 'done' ? 'done' : 'pending',
        }));
        await client.query(
          `INSERT INTO revision_items (session_id, problem_id, revision_status)
           SELECT $1, p.id, x.status
           FROM jsonb_to_recordset($3::jsonb) AS x(client_id text, status text)
           JOIN problems p ON p.user_id = $2 AND p.client_id = x.client_id
           ON CONFLICT DO NOTHING`,
          [sessRows[0].id, userId, JSON.stringify(items)]
        );
      }
    }

    if (Array.isArray(data.revisionHistory)) {
      await client.query('DELETE FROM revision_history WHERE user_id = $1', [userId]);
      await bulkInsert(
        client,
        'revision_history',
        [['user_id', 'uuid'], ['event_date', 'timestamptz'], ['event_type', 'text'], ['metadata', 'jsonb']],
        data.revisionHistory
          .filter((h) => h)
          .map((h) => ({
            user_id: userId,
            event_date: toDate(h.date),
            event_type: h.type || 'completed',
            metadata: h.metadata && typeof h.metadata === 'object' ? h.metadata : {},
          }))
      );
    }

    if (Array.isArray(data.contestHistory)) {
      await client.query('DELETE FROM contest_history WHERE user_id = $1', [userId]);
      await bulkInsert(
        client,
        'contest_history',
        [
          ['user_id', 'uuid'], ['contest_id', 'text'], ['name', 'text'], ['platform', 'text'],
          ['contest_date', 'timestamptz'], ['duration_minutes', 'int'], ['ended_at', 'timestamptz'],
          ['upsolve_added', 'boolean'],
        ],
        data.contestHistory
          .filter((h) => h && h.name)
          .map((h) => ({
            user_id: userId,
            contest_id: h.contestId != null ? String(h.contestId) : null,
            name: h.name,
            platform: h.platform || 'Other',
            contest_date: toDate(h.date),
            duration_minutes: parseInt(h.duration, 10) || null,
            ended_at: toDate(h.endedAt),
            upsolve_added: !!h.upsolveAdded,
          }))
      );
    }

    if (Array.isArray(data.contestPerformances)) {
      await client.query('DELETE FROM contest_performances WHERE user_id = $1', [userId]);
      await bulkInsert(
        client,
        'contest_performances',
        [
          ['user_id', 'uuid'], ['client_id', 'text'], ['contest_id', 'text'], ['contest_name', 'text'],
          ['platform', 'text'], ['contest_date', 'timestamptz'], ['duration_minutes', 'int'],
          ['solved_live', 'int'], ['problems', 'jsonb'], ['notes', 'text'], ['logged_at', 'timestamptz'],
        ],
        data.contestPerformances
          .filter((p) => p && (p.contestName || p.name))
          .map((p) => ({
            user_id: userId,
            client_id: String(p.id ?? Date.now() + Math.random()),
            contest_id: p.contestId != null ? String(p.contestId) : null,
            contest_name: p.contestName || p.name,
            platform: p.platform || 'Other',
            contest_date: toDate(p.contestDate || p.date),
            duration_minutes: parseInt(p.duration, 10) || 120,
            solved_live: parseInt(p.solvedLive, 10) || 0,
            problems: Array.isArray(p.problems) ? p.problems : [],
            notes: p.notes || '',
            logged_at: toDate(p.loggedAt),
          }))
      );
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  return loadFullState(userId);
}
