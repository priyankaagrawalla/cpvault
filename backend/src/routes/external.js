import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import {
  getUpcomingContests,
  getLeetCodeSolved,
  getLeetCodeProfile,
  getAtCoderSolved,
} from '../services/externalPlatforms.js';

const router = Router();
router.use(requireAuth);

const HANDLE_RE = /^[A-Za-z0-9_.-]{1,40}$/;

function handleParam(req, res) {
  const h = String(req.params.handle || '').trim();
  if (!HANDLE_RE.test(h)) {
    res.status(400).json({ error: 'Invalid handle' });
    return null;
  }
  return h;
}

function sendUpstreamError(res, err) {
  const status = err.status === 404 ? 404 : 502;
  res.status(status).json({ error: err.message || 'Upstream request failed' });
}

/** Upcoming contests from Codeforces, AtCoder, CodeChef and LeetCode (cached 15 min). */
router.get('/contests', async (_req, res) => {
  res.json(await getUpcomingContests());
});

router.get('/leetcode/:handle/solved', async (req, res) => {
  const h = handleParam(req, res);
  if (!h) return;
  try {
    res.json(await getLeetCodeSolved(h));
  } catch (err) {
    sendUpstreamError(res, err);
  }
});

router.get('/leetcode/:handle/profile', async (req, res) => {
  const h = handleParam(req, res);
  if (!h) return;
  try {
    res.json(await getLeetCodeProfile(h));
  } catch (err) {
    sendUpstreamError(res, err);
  }
});

router.get('/atcoder/:handle/solved', async (req, res) => {
  const h = handleParam(req, res);
  if (!h) return;
  try {
    res.json(await getAtCoderSolved(h));
  } catch (err) {
    sendUpstreamError(res, err);
  }
});

export default router;
