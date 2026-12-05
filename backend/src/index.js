import express from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { config } from './config.js';
import { rateLimit } from './middleware/rateLimit.js';

import authRoutes from './routes/auth.js';
import dataRoutes from './routes/data.js';
import profileRoutes from './routes/profile.js';
import handlesRoutes from './routes/handles.js';
import problemsRoutes from './routes/problems.js';
import notesRoutes from './routes/notes.js';
import revisionRoutes from './routes/revision.js';
import contestsRoutes from './routes/contests.js';
import upsolveRoutes from './routes/upsolve.js';
import adminRoutes from './routes/admin.js';
import notificationsRoutes from './routes/notifications.js';
import externalRoutes from './routes/external.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.set('trust proxy', 1); // Render / Vercel sit behind a proxy
app.disable('x-powered-by');
app.use(cors({ origin: config.corsOrigin, credentials: true }));
app.use(express.json({ limit: '10mb' }));
app.use((req, _res, next) => {
  if (req.body === undefined) req.body = {};
  next();
});

app.get('/api/health', (_req, res) => res.json({ ok: true }));

// Slow down brute-force attempts on credential endpoints.
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 30 });
app.use(['/api/auth/login', '/api/auth/register', '/api/auth/forgot-password', '/api/auth/reset-password'], authLimiter);

app.use('/api/auth', authRoutes);
app.use('/api/data', dataRoutes);
app.use('/api/profile', profileRoutes);
app.use('/api/handles', handlesRoutes);
app.use('/api/problems', problemsRoutes);
app.use('/api/notes', notesRoutes);
app.use('/api/revision', revisionRoutes);
app.use('/api/contests', contestsRoutes);
app.use('/api/upsolve', upsolveRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/external', rateLimit({ windowMs: 60 * 1000, max: 30 }), externalRoutes);

app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

const frontendDist = path.join(__dirname, '../../frontend/dist');
if (config.serveFrontend && fs.existsSync(path.join(frontendDist, 'index.html'))) {
  app.use(express.static(frontendDist));
  app.use((req, res, next) => {
    if (req.method !== 'GET') return next();
    res.sendFile(path.join(frontendDist, 'index.html'));
  });
  console.log('Serving frontend from', frontendDist);
}

// Express 5 forwards rejected async handlers here, so a DB hiccup returns 500 instead of crashing.
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body too large' });
  }
  if (err.code === '22P02') return res.status(400).json({ error: 'Invalid identifier' });
  if (err.code === '23502' || err.code === '23514') return res.status(400).json({ error: 'Missing or invalid fields' });
  console.error(err);
  res.status(err.status || 500).json({ error: err.expose ? err.message : 'Internal server error' });
});

app.listen(config.port, () => {
  console.log(`CP Vault API running on http://localhost:${config.port}`);
});
