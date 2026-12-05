import dotenv from 'dotenv';

dotenv.config();

const isProd = process.env.NODE_ENV === 'production';

function parseCorsOrigin() {
  if (process.env.CORS_ORIGIN) {
    const origins = process.env.CORS_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean);
    return origins.length === 1 ? origins[0] : origins;
  }
  return isProd ? true : 'http://localhost:5173';
}

const DEV_SECRET = 'dev-secret-change-in-production';
const jwtSecret = process.env.JWT_SECRET || DEV_SECRET;
if (isProd && jwtSecret === DEV_SECRET) {
  console.error('JWT_SECRET must be set in production.');
  process.exit(1);
}

export const config = {
  isProd,
  port: parseInt(process.env.PORT || '3001', 10),
  databaseUrl: process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/cpvault',
  jwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  corsOrigin: parseCorsOrigin(),
  // Serve the built frontend from the API unless explicitly disabled (split Vercel + Render deploy).
  serveFrontend: process.env.SERVE_FRONTEND !== 'false',
};
