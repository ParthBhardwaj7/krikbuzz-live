import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { applyMut, BallMessage, clone, MatchState, Player, replay } from '@krikbuzz/cricket';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { config } from './config';
import { Bus, Db, Envelope, RedisService } from './infra';
import { count, observe } from './metrics-store';

const RING = 800;
const PAGE = 2000;
const MAX_BUFFER = 1_000_000;

interface Out { seq?: number; json: string; room?: string }
/** `room` is the chat room this fan reads, or null when their chat is closed, so nobody pays for chat they do not see. */
interface Fan { ws: WebSocket; live: boolean; pending: Out[]; lastSent: number; alive: boolean; room: string | null; notes: number }
interface Entry { seq: number; json: string; msg: BallMessage }

export interface Channel {
  id: string;
  teams: [{ code: string; name: string }, { code: string; name: string }];
  players: Map<string, Player>;
  lineups: [string[], string[]];
  lastSeq: number;
  state: MatchState | null;
  ring: Entry[];
  fans: Set<Fan>;
  queue: Promise<void>;
  order: Map<string, number>;
  watching: number;
}

/** Sends every ball to every connected fan, in order, with no gaps. */
@Injectable()
export class Hub implements OnModuleDestroy {
  private log = new Logger('Hub');
  private channels = new Map<string, Channel>();
  private loading = new Map<string, Promise<Channel | null>>();
  private wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  private timers: NodeJS.Timeout[] = [];
  private perIp = new Map<string, number>();
  started = false;
  private listeners: ((b: BallMessage, ch: Channel) => void)[] = [];

  constructor(private db: Db, private bus: Bus, private redis: RedisService) {}

  async start(server: Server) {
    this.bus.on((e) => void this.receive(e));
    for (const m of await this.db.rows('SELECT id FROM matches')) await this.channel(m.id);
    server.on('upgrade', (req, socket, head) => void this.upgrade(req, socket, head));
    this.timers.push(setInterval(() => void this.watchdog(), 200), setInterval(() => this.heartbeat(), 20_000), setInterval(() => void this.presence(), 5000));
    this.started = true;
  }
  get connections() { return [...this.channels.values()].reduce((n, ch) => n + ch.fans.size, 0); }
  onBall(fn: (b: BallMessage, ch: Channel) => void) { this.listeners.push(fn); }

  /** Loads a match from Postgres on first use. Returns null when there is no such match. */
  async channel(id: string): Promise<Channel | null> {
    const have = this.channels.get(id);
    if (have) return have;
    let job = this.loading.get(id);
    if (!job) {
      job = this.load(id).finally(() => this.loading.delete(id));
      this.loading.set(id, job);
    }
    return job;
  }
  private async load(id: string): Promise<Channel | null> {
    const m = await this.db.one('SELECT * FROM matches WHERE id = $1', [id]);
    if (!m) return null;
    const rows = await this.db.rows('SELECT * FROM players WHERE match_id = $1 ORDER BY team, batting_order', [id]);
    const players = new Map<string, Player>(rows.map((p) => [p.id, { id: p.id, name: p.name, team: p.team, order: p.batting_order, role: p.role }]));
    const side = (code: string) => rows.filter((p) => p.team === code).map((p) => p.id as string);
    const from = Math.min(m.edition_start_seq, m.last_seq - 300);
    const ring = (await this.db.rows('SELECT message::text AS json FROM balls WHERE match_id = $1 AND seq >= $2 ORDER BY seq', [id, from])).map((r) => this.entry(r.json));
    const last = ring[ring.length - 1];
    const lineups: [string[], string[]] = [side(m.team_a.code), side(m.team_b.code)];
    const ch: Channel = {
      id, teams: [m.team_a, m.team_b], players, lineups, ring, lastSeq: last?.seq ?? m.last_seq,
      state: last ? replay(lineups, ring.filter((e) => e.msg.edition === last.msg.edition).map((e) => e.msg)) : null,
      fans: new Set(), queue: Promise.resolve(), order: new Map(), watching: 0,
    };
    this.channels.set(id, ch);
    return ch;
  }
  private entry(json: string): Entry { const msg = JSON.parse(json) as BallMessage; return { seq: msg.seq, json, msg }; }

  /** Balls and events go through one queue per match, so order is never lost. */
  private async receive(e: Envelope) {
    const ch = await this.channel(e.matchId);
    if (!ch) return;
    ch.queue = ch.queue.then(async () => {
      if (e.type === 'ball') {
        const ball = this.entry(e.json);
        if (ball.seq > ch.lastSeq + 1) await this.fillGap(ch, ball.seq - 1);
        this.deliver(ch, ball);
        return;
      }
      if (e.seq !== undefined) {
        // An event re-sent by the outbox after an outage must not overwrite a newer one.
        if (e.seq <= (ch.order.get(e.type) ?? 0)) return;
        ch.order.set(e.type, e.seq);
      }
      this.broadcast(ch, { json: e.json, room: e.room });
    }).catch((err) => this.log.error(`${ch.id}: ${err.message}`));
  }
  private deliver(ch: Channel, ball: Entry) {
    if (ball.seq !== ch.lastSeq + 1) return; // already sent
    ch.state = ch.state?.edition === ball.msg.edition ? applyMut(clone(ch.state), ball.msg) : replay(ch.lineups, [ball.msg]);
    ch.lastSeq = ball.seq;
    ch.ring.push(ball);
    if (ch.ring.length > RING) ch.ring.splice(0, ch.ring.length - RING);
    this.broadcast(ch, ball);
    observe('ball_fanout_latency_ms', Date.now() - ball.msg.ts);
    for (const fn of this.listeners) fn(ball.msg, ch);
  }
  /** Postgres is the only recovery source. Redis is never trusted to hold history. */
  private async fillGap(ch: Channel, upTo: number) {
    const rows = await this.db.rows('SELECT message::text AS json FROM balls WHERE match_id = $1 AND seq > $2 AND seq <= $3 ORDER BY seq', [ch.id, ch.lastSeq, upTo]);
    if (rows.length > 1) this.log.warn(`${ch.id}: recovered ${rows.length} balls from Postgres`);
    for (const r of rows) this.deliver(ch, this.entry(r.json));
  }
  /** Finds balls this instance never heard about, for example while Redis was down. */
  private behind = new Map<string, number>();
  private checking = false;
  private async watchdog() {
    if (this.checking) return;
    this.checking = true;
    try {
      for (const m of await this.db.rows('SELECT id, last_seq FROM matches')) {
        const ch = await this.channel(m.id);
        if (!ch) continue;
        if (m.last_seq <= ch.lastSeq) { this.behind.delete(m.id); continue; }
        const since = this.behind.get(m.id) ?? Date.now();
        this.behind.set(m.id, since);
        // A ball still on its way gets a moment to arrive. With Redis down it is not coming, so fetch it now.
        if (this.redis.ready && Date.now() - since < 250) continue;
        ch.queue = ch.queue.then(() => this.fillGap(ch, m.last_seq)).catch(() => undefined);
      }
    } catch { /* Postgres is away; the next pass tries again */ }
    this.checking = false;
  }

  private broadcast(ch: Channel, out: Out) { for (const fan of ch.fans) if (!out.room || out.room === fan.room) this.push(fan, out); }
  private push(fan: Fan, out: Out) {
    if (!fan.live) { fan.pending.push(out); return; }
    if (out.seq !== undefined) { if (out.seq <= fan.lastSent) return; fan.lastSent = out.seq; }
    if (fan.ws.bufferedAmount > MAX_BUFFER) { count('ws_slow_consumer_closes_total'); fan.ws.close(4408, 'too slow, reconnect to replay'); return; }
    fan.ws.send(out.json);
  }

  private async upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    const url = new URL(req.url ?? '/', 'http://local');
    if (url.pathname !== '/ws') return socket.destroy();
    socket.on('error', () => undefined);
    // The proxy adds the caller's real address at the end. Anything before that was written by the caller.
    const ip = (config.trustProxy && String(req.headers['x-forwarded-for'] ?? '').split(',').pop()?.trim()) || req.socket.remoteAddress || '';
    if ((this.perIp.get(ip) ?? 0) >= config.socketsPerIp) { count('ws_refused_total'); socket.end('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n'); return; }
    this.perIp.set(ip, (this.perIp.get(ip) ?? 0) + 1);
    socket.on('close', () => { const n = (this.perIp.get(ip) ?? 1) - 1; if (n > 0) this.perIp.set(ip, n); else this.perIp.delete(ip); });
    const ch = await this.channel(url.searchParams.get('matchId') ?? '').catch(() => null);
    this.wss.handleUpgrade(req, socket, head, (ws) => void this.connect(ws, ch, url.searchParams.get('since')));
  }
  private async connect(ws: WebSocket, ch: Channel | null, raw: string | null) {
    ws.on('error', () => undefined);
    const refuse = (status: number, code: string, message: string) => {
      ws.send(JSON.stringify({ type: 'error', code, message }));
      ws.close(status, code);
    };
    if (!ch) return refuse(4404, 'MATCH_NOT_FOUND', 'There is no match with that id.');
    if (raw !== null && raw !== '' && !/^\d{1,15}$/.test(raw)) return refuse(4400, 'BAD_SINCE', 'since must be a whole number.');

    // Register first, then read history: nothing can fall between the replay and the live feed.
    const fan: Fan = { ws, live: false, pending: [], lastSent: 0, alive: true, room: 'all', notes: 0 };
    ch.fans.add(fan);
    const high = ch.lastSeq;
    const since = raw ? Number(raw) : raw === null || raw === '' ? high : 0;
    ws.on('close', () => ch.fans.delete(fan));
    ws.on('pong', () => { fan.alive = true; });
    // The only thing a fan may say here is which chat room they are reading.
    ws.on('message', (raw) => {
      if (++fan.notes > 60) { ws.close(4429, 'too many messages'); return; }
      try { const m = JSON.parse(String(raw)); if (m.type === 'chat_room') fan.room = ['all', 'a', 'b'].includes(m.room) ? m.room : null; } catch { /* not for us */ }
    });

    fan.lastSent = Math.min(since, high);
    ws.send(JSON.stringify({ type: 'hello', matchId: ch.id, highWatermark: high, replayCount: Math.max(0, high - since), serverTime: Date.now(), watching: ch.watching }));
    try {
      if (since < high) {
        const first = ch.ring[0]?.seq ?? Infinity;
        if (first <= since + 1) {
          for (const b of ch.ring) if (b.seq > since && b.seq <= high) { ws.send(b.json); fan.lastSent = b.seq; }
        } else {
          while (fan.lastSent < high && ws.readyState === ws.OPEN) {
            const rows = await this.db.rows('SELECT seq, message::text AS json FROM balls WHERE match_id = $1 AND seq > $2 AND seq <= $3 ORDER BY seq LIMIT $4', [ch.id, fan.lastSent, high, PAGE]);
            if (!rows.length) break;
            for (const r of rows) { ws.send(r.json); fan.lastSent = r.seq; }
            while (ws.bufferedAmount > MAX_BUFFER / 2 && ws.readyState === ws.OPEN) await new Promise((r) => setTimeout(r, 20));
          }
        }
      }
      if (since < high) count('ws_replay_balls_total', {}, high - since);
      fan.live = true;
      for (const out of fan.pending.splice(0)) this.push(fan, out);
    } catch { ws.close(1011, 'replay failed'); }
  }

  private heartbeat() {
    for (const ch of this.channels.values())
      for (const fan of ch.fans) {
        if (!fan.alive) { fan.ws.terminate(); continue; }
        fan.alive = false;
        fan.notes = 0;
        fan.ws.ping();
      }
  }
  /** Adds up viewers across instances. */
  private async presence() {
    for (const ch of this.channels.values()) {
      let total = ch.fans.size;
      try {
        const key = `watch:${ch.id}`;
        await this.redis.client.hset(key, config.instanceId, `${ch.fans.size}:${Date.now()}`);
        await this.redis.client.expire(key, 60);
        total = Object.values(await this.redis.client.hgetall(key)).reduce((sum, v) => {
          const [n, at] = v.split(':').map(Number);
          return Date.now() - at < 12_000 ? sum + n : sum;
        }, 0);
      } catch { /* the local count is good enough */ }
      ch.watching = total;
      this.broadcast(ch, { json: JSON.stringify({ type: 'presence', matchId: ch.id, watching: total }) });
    }
  }
  /** Runs before the HTTP server closes; open sockets would otherwise hold a restart up forever. */
  async onModuleDestroy() {
    this.timers.forEach(clearInterval);
    const fans = [...this.channels.values()].flatMap((ch) => [...ch.fans]);
    for (const f of fans) f.ws.close(1012, 'server restarting');
    if (fans.length) await new Promise((r) => setTimeout(r, 300));
    for (const f of fans) f.ws.terminate();
    this.wss.close();
  }
}
