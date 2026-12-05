import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { pool } from '../db/pool.js';
import { sendContestEmail, isEmailConfigured } from '../services/email.js';
import { getUpcomingContests } from '../services/externalPlatforms.js';
import { frontendBaseUrl } from '../services/passwordReset.js';

const router = Router();
const DIGEST_DAYS = 3;

async function contestsForDigest() {
  const { contests } = await getUpcomingContests();
  const until = Date.now() + DIGEST_DAYS * 86400000;
  return contests.filter((c) => Date.parse(c.date) <= until);
}

/** Send yourself a digest of contests in the next few days (to your account email). */
router.post('/contest-reminders', requireAuth, async (req, res) => {
  if (!isEmailConfigured()) {
    return res.status(503).json({ error: 'Email is not set up on this server.' });
  }
  const contests = await contestsForDigest();
  const ok = await sendContestEmail(req.user.email, contests, { days: DIGEST_DAYS, appUrl: frontendBaseUrl() });
  res.json({ ok, sent: ok ? 1 : 0, contests: contests.length });
});

/** Cron: POST with header x-cron-secret: NOTIFY_CRON_SECRET. Emails every user who enabled digests. */
router.post('/cron/contest-reminders', async (req, res) => {
  const cronSecret = process.env.NOTIFY_CRON_SECRET;
  if (!cronSecret || req.headers['x-cron-secret'] !== cronSecret) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const contests = await contestsForDigest();
  const { rows } = await pool.query(
    `SELECT u.email FROM users u
     JOIN user_settings us ON us.user_id = u.id
     WHERE (us.prefs->>'emailEnabled')::boolean = true`
  );
  let sent = 0;
  for (const row of rows) {
    try {
      if (await sendContestEmail(row.email, contests, { days: DIGEST_DAYS, appUrl: frontendBaseUrl() })) sent++;
    } catch (err) {
      console.error('[email] digest failed for a user:', err.message);
    }
  }
  res.json({ ok: true, sent, contests: contests.length });
});

export default router;
