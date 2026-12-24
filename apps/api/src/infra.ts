import { Global, HttpException, Injectable, Logger, Module, OnApplicationShutdown } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Redis from 'ioredis';
import { Client, Pool, PoolClient, QueryResultRow, types } from 'pg';
import { config } from './config';

types.setTypeParser(20, Number); // bigint: seq stays far below 2^53

export const fail = (status: number, code: string, message: string, extra: object = {}) =>
  new HttpException({ error: { code, message, ...extra } }, status);

/** True when Postgres itself is away, as opposed to a query that was wrong. */
export const lostDatabase = (e: any) => /^(ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|EPIPE|57P0[1-3]|08\w{3}|53300)$/.test(e?.code ?? '') || /timeout|connection (terminated|ended)|not queryable/i.test(e?.message ?? '');

@Injectable()
export class Db implements OnApplicationShutdown {
  readonly pool = new Pool({ connectionString: config.databaseUrl, max: 15, connectionTimeoutMillis: 1500, query_timeout: 8000 });
  private log = new Logger('Db');
  constructor() { this.pool.on('error', (e) => this.log.warn(`idle connection lost: ${e.message}`)); }

  async rows<T extends QueryResultRow = any>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await this.pool.query<T>(sql, params)).rows;
  }
  async one<T extends QueryResultRow = any>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    return (await this.rows<T>(sql, params))[0];
  }
  async tx<T>(work: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    let broken = false;
    try {
      await c.query('BEGIN');
      const out = await work(c);
      await c.query('COMMIT');
      return out;
    } catch (e) {
      // A connection that cannot even roll back is dead. Throw it away instead of handing it to the next caller.
      if (lostDatabase(e)) broken = true; else await c.query('ROLLBACK').catch(() => { broken = true; });
      throw e;
    } finally { c.release(broken); }
  }
  /** Runs any new .sql file once. The lock stops two instances from migrating together. */
  async migrate(dir = resolve(__dirname, '../migrations')) {
    // Its own connection, because a migration may take longer than a normal query is allowed to.
    const c = new Client({ connectionString: config.databaseUrl });
    await c.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT pg_advisory_xact_lock(hashtext('krikbuzz:migrate'))");
      await c.query('CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY, run_at timestamptz DEFAULT now())');
      const done = new Set((await c.query('SELECT name FROM migrations')).rows.map((r) => r.name));
      for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
        if (done.has(file)) continue;
        await c.query(readFileSync(resolve(dir, file), 'utf8'));
        await c.query('INSERT INTO migrations (name) VALUES ($1)', [file]);
        this.log.log(`applied ${file}`);
      }
      await c.query('COMMIT');
    } finally { await c.end(); }
  }
  async onApplicationShutdown() { await this.pool.end().catch(() => undefined); }
}

const LIMIT_LUA = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, ARGV[1] - ARGV[2])
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[3]) then
  return ARGV[2] - (ARGV[1] - redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')[2])
end
redis.call('ZADD', KEYS[1], ARGV[1], ARGV[4])
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 0`;

@Injectable()
export class RedisService implements OnApplicationShutdown {
  private log = new Logger('Redis');
  private options = { maxRetriesPerRequest: 1, enableOfflineQueue: false, retryStrategy: (n: number) => Math.min(n * 200, 2000) };
  readonly client = new Redis(config.redisUrl, this.options);
  readonly sub = new Redis(config.redisUrl, { ...this.options, enableOfflineQueue: true, maxRetriesPerRequest: null });
  private memory = new Map<string, number[]>();
  private down = false;
  constructor() {
    for (const c of [this.client, this.sub]) {
      c.on('error', (e) => { if (!this.down) this.log.warn(`unavailable: ${e.message}`); this.down = true; });
      c.on('ready', () => { if (this.down) this.log.log('back'); this.down = false; });
    }
  }
  get ready() { return this.client.status === 'ready' && this.sub.status === 'ready'; }

  /** Sliding window. Returns 0 when allowed, or the milliseconds to wait. */
  async limit(key: string, max: number, windowMs: number): Promise<number> {
    const now = Date.now();
    try {
      return Number(await this.client.eval(LIMIT_LUA, 1, `rl:${key}`, now, windowMs, max, `${now}-${Math.random()}`));
    } catch {
      // Redis is down: keep limiting inside this process instead of letting everything through.
      const hits = (this.memory.get(key) ?? []).filter((t) => t > now - windowMs);
      if (hits.length >= max) return windowMs - (now - hits[0]);
      hits.push(now);
      if (this.memory.size > 20000) this.memory.clear();
      this.memory.set(key, hits);
      return 0;
    }
  }
  /** Forgets a limit, for example after the right password. */
  async clearLimit(key: string) { this.memory.delete(key); await this.client.del(`rl:${key}`).catch(() => undefined); }
  /** Takes back the newest hit, so things that went well do not use up a shared allowance. */
  async refund(key: string) { this.memory.get(key)?.pop(); await this.client.zpopmax(`rl:${key}`).catch(() => undefined); }
  async get(key: string) { return this.client.get(key).catch(() => null); }
  async set(key: string, value: string, seconds: number) { await this.client.set(key, value, 'EX', seconds).catch(() => undefined); }
  onApplicationShutdown() { this.client.disconnect(); this.sub.disconnect(); }
}

/** Keeps the last good answer to a public question, so the site still reads while Postgres is away. */
@Injectable()
export class LastGood {
  private kept = new Map<string, unknown>();
  async get<T>(key: string, load: () => Promise<T>): Promise<T> {
    try {
      const value = await load();
      this.kept.delete(key);
      this.kept.set(key, value);
      if (this.kept.size > 500) this.kept.delete(this.kept.keys().next().value!);
      return value;
    } catch (e) {
      if (lostDatabase(e) && this.kept.has(key)) return this.kept.get(key) as T;
      throw e;
    }
  }
}

/** `room` is set only on chat events, which go just to the fans reading that room. */
export interface Envelope { matchId: string; type: string; json: string; seq?: number; room?: string }

/**
 * Carries events to every instance. Local sockets always get them directly; Redis pub/sub only
 * carries them to the other instances. Losing Redis can delay a ball elsewhere but never lose it,
 * because every hub checks its sequence against Postgres.
 */
@Injectable()
export class Bus {
  private emitter = new EventEmitter().setMaxListeners(50);
  constructor(private redis: RedisService) {
    void redis.sub.subscribe(config.busChannel).catch(() => undefined);
    redis.sub.on('message', (_c, raw) => {
      const { from, e } = JSON.parse(raw) as { from: string; e: Envelope };
      if (from !== config.instanceId) this.emitter.emit('event', e);
    });
  }
  on(fn: (e: Envelope) => void) { this.emitter.on('event', fn); }
  async publish(e: Envelope) {
    this.emitter.emit('event', e);
    await this.redis.client.publish(config.busChannel, JSON.stringify({ from: config.instanceId, e }));
  }
  /** For events that clients can fetch again, such as chat and the leaderboard. */
  send(matchId: string, type: string, body: object, room?: string) {
    void this.publish({ matchId, type, json: JSON.stringify({ type, matchId, ...body }), room }).catch(() => undefined);
  }
}

@Global()
@Module({ providers: [Db, RedisService, Bus, LastGood], exports: [Db, RedisService, Bus, LastGood] })
export class InfraModule {}
