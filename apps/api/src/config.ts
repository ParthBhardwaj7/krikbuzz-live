import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const envFile = [resolve(process.cwd(), '.env'), resolve(__dirname, '../../../.env')].find(existsSync);
if (envFile) process.loadEnvFile(envFile);

const env = process.env;
const production = env.NODE_ENV === 'production';
if (production && (env.JWT_SECRET ?? '').length < 32) throw new Error('JWT_SECRET must be set to at least 32 characters');

export const config = {
  production,
  port: Number(env.PORT ?? 3000),
  databaseUrl: env.DATABASE_URL ?? 'postgres://krikbuzz:krikbuzz@localhost:55432/krikbuzz',
  redisUrl: env.REDIS_URL ?? 'redis://localhost:56379',
  busChannel: env.BUS_CHANNEL || 'krikbuzz:events',
  instanceId: `${env.INSTANCE_ID ?? 'api'}-${randomBytes(3).toString('hex')}`,
  jwtSecret: env.JWT_SECRET || randomBytes(32).toString('hex'),
  admin: { email: env.ADMIN_EMAIL?.trim().toLowerCase(), password: env.ADMIN_PASSWORD },
  nvidia: { key: env.NVIDIA_API_KEY ?? '', model: env.NVIDIA_MODEL || 'nvidia/nemotron-3.5-super-vl-120b-a12b', baseUrl: env.NVIDIA_BASE_URL || 'https://integrate.api.nvidia.com/v1' },
  gemini: {
    key: env.GEMINI_API_KEY ?? '',
    model: env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    baseUrl: env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta',
  },
  aiDailyCalls: Number(env.AI_DAILY_CALLS ?? 15000),
  metricsPassword: env.METRICS_PASSWORD ?? '',
  vapid: { publicKey: env.VAPID_PUBLIC_KEY ?? '', privateKey: env.VAPID_PRIVATE_KEY ?? '', subject: env.VAPID_SUBJECT || 'mailto:admin@example.com' },
  webDir: env.WEB_DIR ?? resolve(__dirname, '../../web/out'),
  trustProxy: env.TRUST_PROXY === 'true',
  siteUrl: (env.SITE_URL ?? '').replace(/\/$/, ''),
  // One address can be a whole stadium's wifi, so these are generous. They stop one machine, not a crowd.
  socketsPerIp: Number(env.SOCKETS_PER_IP || 500),
  signupsPerIp: Number(env.SIGNUPS_PER_IP || 100),
  keepBallsHours: Number(env.KEEP_BALLS_HOURS || 24),
  simulator: env.SIMULATOR !== 'off',
};
