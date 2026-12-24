import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { bowl, bucketOf, BUCKETS, current, newMatch, pointsFor, replay, resultOf, MatchState, Player } from '@krikbuzz/cricket';
import { InjectEvent, nextDelivery } from '@krikbuzz/cricket/dist/simulator';
import { randomInt } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { Client, PoolClient } from 'pg';
import { config } from './config';
import { Bus, Db, RedisService } from './infra';
import { observe } from './metrics-store';

/**
 * One ball per call, however late it is. After a stall the next ball waits at least 80% of the
 * interval, so there is never a burst of catch-up balls.
 */
export const nextTarget = (previous: number, now: number, interval: number) => Math.max(previous + interval, now + interval * 0.8);
/** Unpredictable on purpose: anyone who could work out the next ball could win every prediction. */
const chance = () => randomInt(2 ** 32) / 2 ** 32;
export const overKey = (innings: number, over: number) => innings * 100 + over;
export const fromKey = (key: number | null) => (key === null ? null : { innings: Math.floor(key / 100), over: key % 100 });

interface OutboxRow { id: number; event_type: string; aggregate_id: string; sequence_number: number; json: string }

/** Owns the transaction that turns a delivery into a stored, scored, published ball. */
export class MatchEngine {
  private state: MatchState | null = null;
  private lastSeq = -1;
  private players = new Map<string, Player>();
  private lineups: [string[], string[]] = [[], []];
  constructor(private matchId: string, private db: Db) {}

  private async reload(c: PoolClient, m: any) {
    const rows = (await c.query('SELECT * FROM players WHERE match_id = $1 ORDER BY batting_order', [this.matchId])).rows;
    this.players = new Map(rows.map((p) => [p.id, { id: p.id, name: p.name, team: p.team, order: p.batting_order, role: p.role }]));
    this.lineups = [m.team_a.code, m.team_b.code].map((code) => rows.filter((p) => p.team === code).map((p) => p.id)) as [string[], string[]];
    const balls = await c.query(
      'SELECT message FROM balls WHERE match_id = $1 AND edition = (SELECT edition FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT 1) ORDER BY seq', [this.matchId]);
    this.state = replay(this.lineups, balls.rows.map((r) => r.message));
    this.lastSeq = m.last_seq;
  }

  /** Bowls one ball. Returns null when the match is not running. */
  async tick(): Promise<{ intervalMs: number; events: OutboxRow[]; overScored: boolean; edition: number } | null> {
    let next: MatchState | null = null;
    let seq = 0;
    const out = await this.db.tx(async (c) => {
      const m = (await c.query('SELECT * FROM matches WHERE id = $1 FOR UPDATE', [this.matchId])).rows[0];
      if (!m || m.status !== 'live') return null;
      // If anyone else has written a ball, rebuild from what is stored rather than trust memory.
      if (this.lastSeq !== m.last_seq) await this.reload(c, m);

      let s = this.state;
      let fresh = false;
      if (!s || m.edition > s.edition) { s = newMatch(m.edition, m.overs_limit, this.lineups); fresh = true; }
      else if (s.complete) { s = newMatch(s.edition + 1, m.overs_limit, this.lineups); fresh = true; }

      seq = m.last_seq + 1;
      const delivery = nextDelivery(s, this.matchId, this.players, m.inject as InjectEvent | null, chance);
      const played = bowl(s, delivery, { matchId: this.matchId, seq, ts: Date.now(), name: (id) => this.players.get(id)!.name });
      next = played.state;
      const b = played.message;
      const inn = current(next);
      const over = inn.overs[inn.overs.length - 1];
      const key = overKey(b.innings, b.over);

      await c.query(
        `INSERT INTO balls (match_id, seq, edition, innings, over, legal_in_over, striker_id, non_striker_id, bowler_id, runs_bat, completed_runs, is_boundary,
           wide_runs, no_ball_runs, byes, leg_byes, penalty_runs, is_legal, is_ball_faced, wicket_kind, dismissed_player_id, message)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`,
        [b.matchId, seq, b.edition, b.innings, b.over, b.legalInOver, b.strikerId, b.nonStrikerId, b.bowlerId, b.runsBat, b.completedRuns, b.isBoundary,
          b.wide, b.noBall, b.byes, b.legByes, b.penalty, b.isLegal, b.isBallFaced, b.wicket?.kind ?? null, b.wicket?.playerId ?? null, JSON.stringify(b)]);
      await c.query("INSERT INTO commentary (match_id, seq, text, source) VALUES ($1, $2, $3, 'fallback')", [b.matchId, seq, b.commentary.text]);

      let open: number | null = m.open_over_key;
      let locked: number = m.locked_through_key;
      let scored: { innings: number; over: number; runs: number; bucket: string } | null = null;
      if (fresh) {
        await c.query("UPDATE predictions SET status = 'void', scored_at = now() WHERE match_id = $1 AND status = 'open' AND edition < $2", [b.matchId, b.edition]);
        locked = 0;
      }
      const overStarted = over.balls.length === 1;
      if (overStarted) {
        locked = key;
        // The last over of the first innings already opens the chase, so fans always have one to call.
        open = b.over + 1 < b.oversLimit ? key + 1 : b.innings === 1 ? overKey(2, 0) : null;
      }
      if (inn.bowlerId === null || inn.complete) {
        const bucket = bucketOf(over.runs);
        const first = await c.query(
          'INSERT INTO over_results (match_id, edition, innings, over, runs, bucket) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING',
          [b.matchId, b.edition, b.innings, b.over, over.runs, bucket]);
        if (first.rowCount) {
          const points = BUCKETS.map((pick) => pointsFor(pick, bucket));
          await c.query(
            `UPDATE predictions SET status = 'scored', scored_at = now(), points = CASE bucket WHEN '0-5' THEN $5::int WHEN '6-10' THEN $6::int ELSE $7::int END
             WHERE match_id = $1 AND edition = $2 AND innings = $3 AND over = $4 AND status = 'open'`,
            [b.matchId, b.edition, b.innings, b.over, ...points]);
          scored = { innings: b.innings, over: b.over, runs: over.runs, bucket };
        }
      }
      if (inn.complete) {
        // Overs that will never be bowled give nobody any points.
        await c.query("UPDATE predictions SET status = 'void', scored_at = now() WHERE match_id = $1 AND edition = $2 AND innings = $3 AND status = 'open'", [b.matchId, b.edition, b.innings]);
        open = b.innings === 1 ? overKey(2, 0) : null;
      }

      const names: [string, string] = [m.team_a.name, m.team_b.name];
      await c.query(
        `UPDATE matches SET last_seq = $2, edition = $3, edition_start_seq = CASE WHEN $4 THEN $2 ELSE edition_start_seq END, score = $5, result = $6,
           open_over_key = $7, locked_through_key = $8, status = $9, inject = NULL WHERE id = $1`,
        [b.matchId, seq, b.edition, fresh, JSON.stringify(b.score), resultOf(next, names), open, locked, next.complete && !m.loops ? 'completed' : 'live']);

      const events: [string, object][] = [];
      if (fresh) events.push(['EDITION_START', { type: 'edition_start', matchId: b.matchId, edition: b.edition, startSeq: seq, oversLimit: b.oversLimit }]);
      events.push(['BALL_COMMITTED', b]);
      if (overStarted || scored || inn.complete)
        events.push(['OVER_STATE', {
          type: 'over_state', matchId: b.matchId, edition: b.edition, ballSeq: seq, innings: b.innings, over: b.over, status: scored ? 'scored' : 'locked',
          runs: scored?.runs ?? null, bucket: scored?.bucket ?? null, open: fromKey(open), inningsComplete: inn.complete,
        }]);
      const saved: OutboxRow[] = [];
      for (const [type, payload] of events) {
        const json = JSON.stringify(payload);
        const r = await c.query('INSERT INTO outbox_events (event_type, aggregate_id, sequence_number, payload) VALUES ($1,$2,$3,$4) RETURNING id', [type, b.matchId, seq, json]);
        saved.push({ id: r.rows[0].id, event_type: type, aggregate_id: b.matchId, sequence_number: seq, json });
      }
      return { intervalMs: m.interval_ms as number, events: saved, overScored: !!scored, edition: b.edition };
    }).catch((e) => { this.lastSeq = -1; throw e; });
    if (out) { this.state = next; this.lastSeq = seq; }
    return out;
  }
}

/** Publishes committed events. Runs right after a commit, and again from the sweeper if that failed. */
@Injectable()
export class Outbox {
  constructor(private db: Db, private bus: Bus, private redis: RedisService) {}
  async publish(rows: OutboxRow[]) {
    for (const r of rows) {
      const type = JSON.parse(r.json).type as string;
      try {
        await this.bus.publish({ matchId: r.aggregate_id, type, json: r.json, seq: r.sequence_number });
        await this.db.rows('UPDATE outbox_events SET published_at = now(), attempts = attempts + 1 WHERE id = $1', [r.id]);
      } catch {
        await this.db.rows('UPDATE outbox_events SET attempts = attempts + 1 WHERE id = $1', [r.id]).catch(() => undefined);
      }
    }
  }
  async sweep() {
    if (!this.redis.ready) return 0;
    const rows = await this.db.rows<OutboxRow>(
      `SELECT id, event_type, aggregate_id, sequence_number, payload::text AS json FROM outbox_events
       WHERE published_at IS NULL AND created_at < now() - interval '400 milliseconds' ORDER BY id LIMIT 200`);
    await this.publish(rows);
    return rows.length;
  }
}

@Injectable()
export class Simulator implements OnModuleDestroy {
  private log = new Logger('Simulator');
  private lock: Client | null = null;
  private running = new Set<string>();
  private stopped = false;
  private overListeners: ((matchId: string, edition: number) => void)[] = [];
  readonly gaps: number[] = [];
  constructor(private db: Db, private outbox: Outbox) {}

  get leader() { return !!this.lock; }
  onOverScored(fn: (matchId: string, edition: number) => void) { this.overListeners.push(fn); }
  start() { if (config.simulator) void this.lead(); }

  /**
   * Only the instance holding this lock bowls. It uses its own connection, never a pooled one:
   * the lock belongs to the connection, so a recycled pool connection would silently drop it.
   */
  private async lead() {
    while (!this.stopped) {
      const c = new Client({ connectionString: config.databaseUrl, keepAlive: true, connectionTimeoutMillis: 1500, query_timeout: 3000 });
      try {
        let lost = false;
        const gone = () => { lost = true; if (this.lock === c) this.lock = null; };
        c.on('error', gone); c.on('end', gone);
        await c.connect();
        // If this machine dies without a goodbye, Postgres notices within about 2 s and frees the lock.
        await c.query('SET tcp_keepalives_idle = 1; SET tcp_keepalives_interval = 1; SET tcp_keepalives_count = 1');
        while (!this.stopped && !lost) {
          if (!this.lock) {
            const r = await c.query("SELECT pg_try_advisory_lock(hashtext('krikbuzz:leader')) AS ok");
            if (r.rows[0].ok) { this.lock = c; this.log.log(`${config.instanceId} is bowling`); }
          }
          if (this.lock) await this.manage();
          await sleep(this.lock ? 500 : 100); // a waiting instance asks often, so it can take over between two balls
        }
      } catch (e) {
        this.log.warn(`leader check failed: ${(e as Error).message}`);
      }
      if (this.lock === c) this.lock = null;
      // Saying goodbye to a server that is gone can take half a minute, so it gets a moment and no more.
      await Promise.race([c.end().catch(() => undefined), sleep(200)]);
      await sleep(200);
    }
  }
  private ticks = 0;
  private async manage() {
    for (const m of await this.db.rows("SELECT id FROM matches WHERE status = 'live'"))
      if (!this.running.has(m.id)) void this.run(m.id);
    await this.outbox.sweep();
    if (this.ticks++ % 7200 === 0) await this.db.rows("DELETE FROM outbox_events WHERE published_at < now() - interval '1 hour'");
    if (this.ticks % 1200 === 60) void this.tidy().catch((e) => this.log.warn(`clean-up: ${e.message}`));
  }
  /**
   * The looping matches never end, so their old balls would fill the disk. The current match and the one
   * before it always stay. Small steps, so a ball never waits behind a big delete.
   */
  async tidy(hours = config.keepBallsHours) {
    for (let n = 1; n > 0 && !this.stopped;) {
      n = (await this.db.rows(`DELETE FROM balls WHERE (match_id, seq) IN (
         SELECT b.match_id, b.seq FROM balls b JOIN matches m ON m.id = b.match_id
         WHERE m.loops AND b.edition < m.edition - 1 AND b.created_at < now() - $1 * interval '1 hour' ORDER BY b.created_at LIMIT 500) RETURNING 1`, [hours])).length;
      await sleep(50);
    }
    await this.db.rows("DELETE FROM chat_messages WHERE created_at < now() - interval '30 days'");
    await this.db.rows('DELETE FROM revoked_tokens WHERE expires_at < now()');
  }
  private async run(matchId: string) {
    this.running.add(matchId);
    const engine = new MatchEngine(matchId, this.db);
    let target = performance.now();
    let lastBall = 0;
    try {
      // Taking over from another instance: keep its rhythm, so fans see the next ball on time.
      const m = await this.db.one("SELECT m.interval_ms, m.loops, extract(epoch FROM clock_timestamp() - b.created_at) * 1000 AS age FROM matches m JOIN balls b ON b.match_id = m.id AND b.seq = m.last_seq WHERE m.id = $1", [matchId]).catch(() => undefined);
      if (m?.loops) { target += Math.max(0, m.interval_ms - Number(m.age)); lastBall = performance.now() - Number(m.age); }
      while (this.lock && !this.stopped) {
        await sleep(target - performance.now());
        if (!this.lock || this.stopped) break;
        const now = performance.now();
        if (now - target > 250) this.log.warn(`${matchId}: ball is ${Math.round(now - target)} ms late`);
        try {
          const r = await engine.tick();
          if (!r) break;
          if (lastBall) {
            const gap = performance.now() - lastBall;
            this.gaps.push(gap);
            observe('ball_gap_ms', gap);
            if (this.gaps.length > 500) this.gaps.shift();
            if (gap > 2850) this.log.warn(`${matchId}: ${Math.round(gap)} ms between balls`);
          }
          lastBall = performance.now();
          target = nextTarget(target, now, r.intervalMs);
          await this.outbox.publish(r.events);
          if (r.overScored) this.overListeners.forEach((fn) => fn(matchId, r.edition));
        } catch (e) {
          this.log.error(`${matchId}: ${(e as Error).message}`);
          target = performance.now() + 300;
        }
      }
    } finally { this.running.delete(matchId); }
  }
  async onModuleDestroy() {
    this.stopped = true;
    const c = this.lock;
    this.lock = null;
    await c?.end().catch(() => undefined);
  }
}
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)));
