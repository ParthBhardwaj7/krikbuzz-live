import { Body, Controller, Get, HttpCode, Injectable, Logger, Post, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsString, IsUrl, MaxLength, ValidateNested } from 'class-validator';
import webpush from 'web-push';
import { AuthGuard, CurrentUser, User } from './auth';
import { config } from './config';
import { Hub } from './hub';
import { Db, fail } from './infra';
import { Simulator } from './simulator';

class Keys { @IsString() @MaxLength(200) p256dh: string; @IsString() @MaxLength(100) auth: string; }
class SubscribeDto {
  @IsUrl({ protocols: ['https'], require_protocol: true }) @MaxLength(1000) endpoint: string;
  @ValidateNested() @Type(() => Keys) keys: Keys;
}
class UnsubscribeDto { @IsString() @MaxLength(1000) endpoint: string; }
// Only real push services, so nobody can make this server send requests to an address they choose.
const HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/;

@Injectable()
export class PushService {
  private log = new Logger('Push');
  readonly enabled = !!(config.vapid.publicKey && config.vapid.privateKey);
  constructor(private db: Db, private hub: Hub, private sim: Simulator) {}
  start() {
    if (!this.enabled) return;
    webpush.setVapidDetails(config.vapid.subject, config.vapid.publicKey, config.vapid.privateKey);
    this.hub.onBall((b, ch) => {
      if (!b.wicket || !this.sim.leader || ch.id !== 'demo') return;
      const out = ch.players.get(b.wicket.playerId)!.name;
      void this.send({ title: `WICKET! ${out}`, body: `${ch.teams[b.score.batting].name} ${b.score.runs}/${b.score.wickets} in ${b.score.overs} overs`, url: `/match/${ch.id}` });
    });
  }
  /** The UPDATE picks who is due, so nobody gets more than one alert a minute. */
  private async send(payload: object) {
    try {
      const due = await this.db.rows("UPDATE push_subscriptions SET last_sent_at = now() WHERE last_sent_at IS NULL OR last_sent_at < now() - interval '60 seconds' RETURNING *");
      for (let i = 0; i < due.length; i += 50)
        await Promise.all(due.slice(i, i + 50).map(async (s) => {
          try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 60, timeout: 5000 }); }
          catch (e: any) { if (e.statusCode === 404 || e.statusCode === 410) await this.db.rows('DELETE FROM push_subscriptions WHERE endpoint = $1', [s.endpoint]); }
        }));
    } catch (e) { this.log.warn((e as Error).message); }
  }
}

@Controller('api/push')
export class PushController {
  constructor(private db: Db, private push: PushService) {}
  @Get('key') key() { return { publicKey: this.push.enabled ? config.vapid.publicKey : null }; }
  @Post('subscribe') @UseGuards(AuthGuard)
  async subscribe(@CurrentUser() user: User, @Body() dto: SubscribeDto) {
    if (!HOSTS.test(new URL(dto.endpoint).hostname)) throw fail(400, 'BAD_ENDPOINT', 'That is not a known push service.');
    await this.db.rows(
      `INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth) VALUES ($1,$2,$3,$4)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`, [dto.endpoint, user.id, dto.keys.p256dh, dto.keys.auth]);
    return { ok: true };
  }
  @Post('unsubscribe') @HttpCode(200) @UseGuards(AuthGuard)
  async unsubscribe(@CurrentUser() user: User, @Body() dto: UnsubscribeDto) {
    await this.db.rows('DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2', [dto.endpoint, user.id]);
    return { ok: true };
  }
}
