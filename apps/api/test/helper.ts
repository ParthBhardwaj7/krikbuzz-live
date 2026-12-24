import { Client } from 'pg';
import WebSocket from 'ws';

const ADMIN_URL = process.env.TEST_PG ?? 'postgres://krikbuzz:krikbuzz@localhost:55432/krikbuzz';
export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function until<T>(fn: () => T | Promise<T>, ms = 8000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out waiting'); await wait(20); }
}

/** Each test file gets its own empty database, Redis database and event channel, so files run side by side. */
export async function boot(name: string, redisDb: number, env: Record<string, string> = {}) {
  const c = new Client(ADMIN_URL);
  await c.connect();
  await c.query(`DROP DATABASE IF EXISTS kbtest_${name} WITH (FORCE)`);
  await c.query(`CREATE DATABASE kbtest_${name}`);
  await c.end();
  Object.assign(process.env, {
    DATABASE_URL: ADMIN_URL.replace(/\/[^/]+$/, `/kbtest_${name}`), REDIS_URL: `${process.env.TEST_REDIS ?? 'redis://localhost:56379'}/${redisDb}`, BUS_CHANNEL: `test:${name}`,
    ADMIN_EMAIL: 'admin@test.dev', ADMIN_PASSWORD: 'admin-pass-123', GEMINI_API_KEY: '', NVIDIA_API_KEY: '', METRICS_PASSWORD: '', ...env,
  });
  const { startApp } = await import('../src/app');
  const { Db, RedisService } = await import('../src/infra');
  const app = await startApp(0);
  const port = (app.getHttpServer().address() as import("node:net").AddressInfo).port;
  const redis = app.get(RedisService);
  await until(() => redis.ready);
  await redis.client.flushdb();
  return { app, port, url: `http://localhost:${port}`, db: app.get(Db), redis };
}

export async function api(url: string, method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(url + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, headers: res.headers, body: (await res.json()) as any };
}
let n = 0;
export async function fan(url: string, name = 'Fan') {
  const r = await api(url, 'POST', '/api/auth/signup', { email: `fan${++n}-${Date.now()}@test.dev`, password: 'password-123', name });
  return r.body as { token: string; user: { id: string; role: string } };
}
export function listen(port: number, query: string) {
  const ws = new WebSocket(`ws://localhost:${port}/ws?${query}`);
  const all: any[] = [];
  const latency: number[] = [];
  const out = { ws, all, latency, closed: 0, balls: () => all.filter((m) => m.type === 'ball').map((m) => m.seq as number) };
  ws.on('message', (d) => { const m = JSON.parse(String(d)); all.push(m); if (m.type === 'ball') latency.push(Date.now() - m.ts); });
  ws.on('close', (code) => { out.closed = code; });
  return out;
}
export const contiguous = (s: number[]) => s.every((v, i) => i === 0 || v === s[i - 1] + 1);
