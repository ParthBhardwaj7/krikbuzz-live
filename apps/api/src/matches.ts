import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { INJECT_EVENTS, InjectEvent } from '@krikbuzz/cricket/dist/simulator';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import type { Response } from 'express';
import { once } from 'node:events';
import { AdminGuard } from './auth';
import { Hub } from './hub';
import { Bus, Db, fail, LastGood, RedisService } from './infra';
import { createMatch } from './seed';
import { fromKey, Simulator } from './simulator';

export const parseSince = (raw?: string) => {
  if (raw === undefined || raw === '') return 0;
  if (!/^\d{1,15}$/.test(raw)) throw fail(400, 'BAD_SINCE', 'since must be a whole number, zero or more.');
  return Number(raw);
};
export async function requireMatch(db: Db, id: string) {
  const m = await db.one('SELECT * FROM matches WHERE id = $1', [id]);
  if (!m) throw fail(404, 'MATCH_NOT_FOUND', 'There is no match with that id.');
  return m;
}
const view = (m: any) => ({
  id: m.id, title: m.title, teams: [m.team_a, m.team_b], status: m.status, score: m.score, result: m.result,
  oversLimit: m.overs_limit, edition: m.edition, editionStartSeq: m.edition_start_seq, lastSeq: m.last_seq,
  openOver: m.status === 'completed' ? null : fromKey(m.open_over_key), loops: m.loops, intervalMs: m.interval_ms,
});

class SimulateDto {
  @IsOptional() @IsIn(['start', 'pause', 'resume', 'inject', 'speed']) action?: string;
  @IsOptional() @IsIn(INJECT_EVENTS) event?: InjectEvent;
  @IsOptional() @IsInt() @Min(1) @Max(20) oversLimit?: number;
  @IsOptional() @IsInt() @Min(500) @Max(2800) intervalMs?: number;
}

@Controller('api')
export class MatchesController {
  constructor(private db: Db, private hub: Hub, private redis: RedisService, private sim: Simulator, private bus: Bus, private kept: LastGood) {}

  @Get('health') health() { return { status: 'ok' }; }

  /** Ready means this instance can serve fans. Without Postgres it still can, from memory, so it says "degraded" and stays in use. */
  @Get('ready') async ready() {
    if (!this.hub.started) throw fail(503, 'NOT_READY', 'Still starting.');
    const demo = await this.db.one("SELECT extract(epoch FROM now() - max(created_at)) AS age FROM balls WHERE match_id = 'demo' AND seq > (SELECT last_seq - 5 FROM matches WHERE id = 'demo')").catch(() => null);
    if (!demo) return { status: 'degraded', database: false, redis: this.redis.ready, leader: this.sim.leader };
    const gaps = [...this.sim.gaps].sort((a, b) => a - b);
    return { status: 'ready', database: true, redis: this.redis.ready, leader: this.sim.leader, secondsSinceLastBall: demo.age === null ? null : Number(demo.age), maxBallGapMs: gaps.length ? Math.round(gaps[gaps.length - 1]) : null };
  }

  @Get('matches') async list() {
    return this.kept.get('matches', async () => ({ matches: (await this.db.rows("SELECT * FROM matches ORDER BY (id = 'demo') DESC, (status = 'completed'), created_at")).map(view) }));
  }

  @Get('matches/:id') async get(@Param('id') id: string) {
    const card = await this.kept.get(`match:${id}`, () => this.card(id));
    // Memory can be ahead of a saved card while Postgres is away.
    const ch = await this.hub.channel(id).catch(() => null);
    return { ...card, lastSeq: Math.max(card.lastSeq, ch?.lastSeq ?? 0), watching: ch?.watching ?? 0 };
  }
  private async card(id: string) {
    const m = await requireMatch(this.db, id);
    const players = await this.db.rows('SELECT id, team, name, batting_order AS "order", role FROM players WHERE match_id = $1 ORDER BY batting_order', [id]);
    const v = view(m);
    return { ...v, teams: v.teams.map((t: any) => ({ ...t, players: players.filter((p) => p.team === t.code) })) };
  }

  /** Streams in pages, so asking for the whole history never fills the server's memory. */
  @Get('matches/:id/balls') async balls(@Param('id') id: string, @Query('since') raw: string | undefined, @Req() req: any, @Res() res: Response) {
    let since = parseSince(raw);
    const m = await requireMatch(this.db, id);
    // Catching up is free. Downloading the whole history again and again is not.
    if (m.last_seq - since > 2000) {
      const wait = await this.redis.limit(`history:${req.ip}`, 10, 60_000);
      if (wait) throw fail(429, 'RATE_LIMITED', 'Too many full downloads. Ask for newer balls, or wait a minute.', { retryAfter: Math.ceil(wait / 1000) });
    }
    const page = () => this.db.rows('SELECT seq, message::text AS json FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq LIMIT 1000', [id, since]);
    let rows = await page();
    res.type('application/json').write('{"balls":[');
    for (let first = true; rows.length; first = false) {
      const ok = res.write((first ? '' : ',') + rows.map((r) => r.json).join(','));
      if (rows.length < 1000) break;
      if (!ok) await Promise.race([once(res, 'drain'), once(res, 'close')]);
      if (res.destroyed) return;
      since = rows[rows.length - 1].seq;
      rows = await page();
    }
    res.end(']}');
  }

  @Get('matches/:id/commentary') async commentary(@Param('id') id: string, @Query('since') raw?: string, @Query('source') source?: string) {
    const since = parseSince(raw);
    return this.kept.get(`lines:${id}:${source === 'ai'}`, async () => { await requireMatch(this.db, id); return { commentary: await this.db.rows('SELECT seq AS "ballSeq", text, source FROM commentary WHERE match_id = $1 AND seq > $2 AND ($3::text IS NULL OR source = $3) ORDER BY seq LIMIT 1000', [id, since, source === 'ai' ? 'ai' : null]) }; });
  }

  @Get('matches/:id/summaries') async summaries(@Param('id') id: string) {
    return this.kept.get(`summaries:${id}`, async () => { const m = await requireMatch(this.db, id); return { summaries: await this.db.rows('SELECT edition, innings, summary, highlights, source, end_seq AS "ballSeq" FROM innings_summaries WHERE match_id = $1 AND edition = $2 ORDER BY innings', [id, m.edition]) }; });
  }

  @Post('matches/:id/simulate') @HttpCode(200) @UseGuards(AdminGuard)
  async simulate(@Param('id') id: string, @Body() dto: SimulateDto) {
    let m = await this.db.one('SELECT * FROM matches WHERE id = $1', [id]);
    if (!m && dto.action === 'start') {
      if (!/^[a-z0-9-]{1,40}$/.test(id)) throw fail(400, 'BAD_ID', 'A match id uses lower-case letters, numbers and dashes.');
      await this.db.tx((c) => createMatch(c, { id, title: 'Exhibition Match', a: 'MAV', b: 'COM', overs: dto.oversLimit ?? 5 }));
    } else {
      if (!m) throw fail(404, 'MATCH_NOT_FOUND', 'There is no match with that id.');
      switch (dto.action) {
        case 'start':
          // The demo is always running, so starting it again changes nothing.
          if (!m.loops) await this.db.rows(
            `UPDATE matches SET edition = edition + CASE WHEN last_seq = 0 THEN 0 ELSE 1 END, overs_limit = COALESCE($2, overs_limit), status = 'live',
               score = NULL, result = NULL, open_over_key = 100, locked_through_key = 0 WHERE id = $1`, [id, dto.oversLimit ?? null]);
          break;
        case 'pause':
          if (m.loops) throw fail(400, 'DEMO_ALWAYS_RUNS', 'The demo match never pauses.');
          await this.db.rows("UPDATE matches SET status = 'paused' WHERE id = $1 AND status = 'live'", [id]);
          break;
        case 'resume': await this.db.rows("UPDATE matches SET status = 'live' WHERE id = $1 AND status = 'paused'", [id]); break;
        case 'inject':
          if (!dto.event) throw fail(400, 'VALIDATION', `event must be one of ${INJECT_EVENTS.join(', ')}`);
          await this.db.rows('UPDATE matches SET inject = $2 WHERE id = $1', [id, dto.event]);
          break;
        case 'speed':
          if (!dto.intervalMs) throw fail(400, 'VALIDATION', 'intervalMs must be from 500 to 2800');
          await this.db.rows('UPDATE matches SET interval_ms = $2 WHERE id = $1', [id, dto.intervalMs]);
      }
    }
    m = await requireMatch(this.db, id);
    this.bus.send(id, 'match_status', { status: m!.status });
    return { ok: true, state: { ...view(m), nextBall: m!.inject } };
  }
}
