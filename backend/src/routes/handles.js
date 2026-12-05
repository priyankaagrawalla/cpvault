import { Router } from 'express';
import { pool } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { ensureUserRows, updateHandles, handlesFromRow } from '../services/userData.js';

const router = Router();

router.get('/', requireAuth, async (req, res) => {
  await ensureUserRows(req.user.id);
  const { rows } = await pool.query('SELECT * FROM platform_handles WHERE user_id = $1', [req.user.id]);
  res.json(handlesFromRow(rows[0]));
});

/** Partial update: only the platforms present in the body are changed. */
router.put('/', requireAuth, async (req, res) => {
  await ensureUserRows(req.user.id);
  await updateHandles(pool, req.user.id, req.body || {});
  const { rows } = await pool.query('SELECT * FROM platform_handles WHERE user_id = $1', [req.user.id]);
  res.json(handlesFromRow(rows[0]));
});

export default router;
