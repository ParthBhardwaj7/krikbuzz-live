import { Body, Controller, Get, Injectable, Param, Post, Query, UseGuards } from '@nestjs/common';
import { Bucket, BUCKETS } from '@krikbuzz/cricket';
import { IsIn, IsInt, Max, Min } from 'class-validator';
import { AuthGuard, CurrentUser, OptionalAuthGuard, User } from './auth';
import { Bus, Db, fail, LastGood } from './infra';
import { requireMatch } from './matches';
import { overKey, Simulator } from './simulator';

class PredictDto {
  @IsInt() @Min(1) @Max(2) innings: number;
  @IsInt() @Min(0) @Max(49) over: number;
  @IsIn(BUCKETS, { message: `bucket must be one of ${BUCKETS.join(', ')}` }) bucket: Bucket;
}
const FIELDS = 'id, edition, innings, over, bucket, status, points, created_at AS "createdAt"';

@Injectable()
export class PredictionsService {
  constructor(private db: Db, private bus: Bus, sim: Simulator) {
    sim.onOverScored((matchId, edition) => void this.board(matchId, edition).then((b) => this.bus.send(matchId, 'leaderboard', { edition, leaderboard: b })).catch(() => undefined));
  }
  /**
   * FOR SHARE makes this wait for a ball that is being saved right now, then check the open over
   * again. That is what stops a prediction from slipping in after the over has started.
   */
  async predict(matchId: string, user: User, p: PredictDto) {
    const key = overKey(p.innings, p.over);
    try {
      const row = await this.db.one(
        `INSERT INTO predictions (match_id, edition, user_id, innings, over, bucket)
         SELECT m.id, m.edition, $2, $3, $4, $5 FROM matches m WHERE m.id = $1 AND m.open_over_key = $6 AND m.status = 'live' FOR SHARE OF m
         RETURNING ${FIELDS}`, [matchId, user.id, p.innings, p.over, p.bucket, key]);
      if (row) return { prediction: row };
    } catch (e: any) {
      if (e.code === '23505') throw fail(409, 'DUPLICATE_PREDICTION', 'You already called this over.');
      throw e;
    }
    const m = await requireMatch(this.db, matchId);
    if (key <= m.locked_through_key || m.status === 'completed') throw fail(409, 'OVER_LOCKED', 'That over has already started.');
    throw fail(400, 'NOT_THE_OPEN_OVER', 'Only the next over is open for predictions.');
  }
  async board(matchId: string, edition: number | null, userId?: string) {
    return this.db.rows(
      `WITH ranked AS (
         SELECT row_number() OVER (ORDER BY sum(p.points) DESC, count(*) FILTER (WHERE p.points = 10) DESC, u.created_at, u.id)::int AS rank,
                u.id AS "userId", u.name, sum(p.points)::int AS points, count(*) FILTER (WHERE p.points = 10)::int AS exact, count(*)::int AS played
         FROM predictions p JOIN users u ON u.id = p.user_id
         WHERE p.match_id = $1 AND p.status = 'scored' AND ($2::int IS NULL OR p.edition = $2) GROUP BY u.id)
       SELECT * FROM ranked WHERE ${userId ? '"userId" = $3' : 'rank <= 20'} ORDER BY rank`, userId ? [matchId, edition, userId] : [matchId, edition]);
  }
}

@Controller('api/matches/:id')
export class PredictionsController {
  constructor(private service: PredictionsService, private db: Db, private kept: LastGood) {}
  @Post('predictions') @UseGuards(AuthGuard)
  predict(@Param('id') id: string, @CurrentUser() user: User, @Body() dto: PredictDto) { return this.service.predict(id, user, dto); }

  @Get('predictions/mine') @UseGuards(AuthGuard)
  async mine(@Param('id') id: string, @CurrentUser() user: User) {
    const m = await requireMatch(this.db, id);
    return { predictions: await this.db.rows(`SELECT ${FIELDS} FROM predictions WHERE match_id = $1 AND edition = $2 AND user_id = $3 ORDER BY innings DESC, over DESC`, [id, m.edition, user.id]) };
  }
  @Get('leaderboard') @UseGuards(OptionalAuthGuard)
  async leaderboard(@Param('id') id: string, @Query('scope') scope: string | undefined, @CurrentUser() user: User | null) {
    return this.kept.get(`board:${id}:${scope === 'all'}:${user?.id ?? ''}`, async () => {
      const m = await requireMatch(this.db, id);
      const edition = scope === 'all' ? null : m.edition;
      const [leaderboard, me] = await Promise.all([this.service.board(id, edition), user ? this.service.board(id, edition, user.id) : []]);
      return { leaderboard, edition: m.edition, me: me[0] ?? null };
    });
  }
}
