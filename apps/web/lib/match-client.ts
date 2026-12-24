import { useEffect, useState, useSyncExternalStore } from 'react';
import { applyMut, BallMessage, Bucket, MatchState, newMatch, Player, resultOf, Role } from '@krikbuzz/cricket';
import { api, say, session, wsUrl } from './api';
import * as cache from './cache';

export type Conn = 'connecting' | 'live' | 'catching' | 'reconnecting' | 'offline';
export interface MatchInfo {
  id: string; title: string; status: 'live' | 'paused' | 'completed'; result: string | null; oversLimit: number; edition: number;
  editionStartSeq: number; lastSeq: number; loops: boolean; intervalMs: number; watching: number; openOver: OverRef | null;
  teams: { code: string; name: string; players: { id: string; name: string; team: string; order: number; role: Role }[] }[];
}
export interface OverRef { innings: 1 | 2; over: number }
export interface OverState extends OverRef { edition: number; ballSeq: number; status: 'locked' | 'scored'; runs: number | null; bucket: Bucket | null; open: OverRef | null; inningsComplete?: boolean }
export interface Row { rank: number; userId: string; name: string; points: number; exact: number; played: number }
export type Room = 'all' | 'a' | 'b';
export interface Chat { id: number; text: string; ts: number; user: { id: string; name: string; admin?: boolean }; replyTo?: { id: number; name: string; text: string }; reactions?: Record<string, number>; mine?: string[] }
export interface Prediction { id: string; edition: number; innings: 1 | 2; over: number; bucket: Bucket; status: 'open' | 'scored' | 'void'; points: number }
export interface Summary { edition: number; innings: 1 | 2; summary: string; highlights: string[]; source: string; ballSeq: number }
export interface Catchup { summary: string; count: number }

/**
 * Everything the screen shows about one match. lastSeq moves only after a ball has been applied
 * and saved, so a dropped connection or a closed app always resumes from the right place.
 */
export class MatchClient {
  info: MatchInfo | null = null;
  state: MatchState | null = null;
  balls: BallMessage[] = [];
  lines = new Map<number, { text: string; source: string }>();
  conn: Conn = 'connecting';
  behind = 0;
  attempt = 0;
  lastSeq = 0;
  recovered: { count: number; at: number } | null = null;
  catchup: Catchup | null = null;
  over: OverState | null = null;
  board: Row[] | null = null;
  me: Row | null = null;
  chat: Chat[] | null = null;
  mine: Prediction[] = [];
  summaries: Summary[] = [];
  lastResult: string | null = null;
  watching = 0;
  failed = false;
  notFound = false;
  room: Room = 'all';
  private chatOpen = false;
  /** True when the match should be moving and is not. The badge says so instead of claiming to be live. */
  stalled = false;
  private lastBallAt = 0;
  private clock: ReturnType<typeof setInterval> | undefined;

  private players = new Map<string, Player>();
  private ws: WebSocket | null = null;
  private queue: Promise<void> = Promise.resolve();
  private target = 0;
  private resumedFrom: number | null = null;
  private stopped = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private subs = new Set<() => void>();
  private version = 0;
  private pending = false;

  constructor(readonly id: string) {}
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  snapshot = () => this.version;
  /** Groups a burst of balls into one repaint. */
  private changed() {
    if (this.pending) return;
    this.pending = true;
    setTimeout(() => { this.pending = false; this.version++; this.subs.forEach((f) => f()); }, 16);
  }
  name = (id: string) => this.players.get(id)?.name ?? '';
  get squads() { return [...this.players.values()]; }
  team = (i: 0 | 1) => this.info?.teams[i];
  get lineups() { return this.info!.teams.map((t) => t.players.map((p) => p.id)) as [string[], string[]]; }
  get canAct() { return this.conn === 'live'; }
  get openOver(): OverRef | null { return this.over ? this.over.open : this.info?.openOver ?? null; }

  private setInfo(info: MatchInfo) {
    this.info = info;
    this.watching = info.watching;
    this.players = new Map(info.teams.flatMap((t) => t.players).map((p) => [p.id, p]));
  }

  async start() {
    this.clock = setInterval(() => {
      const now = this.conn === 'live' && this.info?.status === 'live' && !!this.state && Date.now() - this.lastBallAt > 3 * (this.info.intervalMs + 200);
      if (now !== this.stalled) { this.stalled = now; this.changed(); }
    }, 1000);
    addEventListener('online', this.wake);
    addEventListener('offline', this.sleep);
    document.addEventListener('visibilitychange', this.wake);
    const saved = await cache.load(this.id);
    if (this.stopped) return;
    if (saved?.balls.length) {
      this.setInfo(saved.info);
      if (!navigator.onLine) try { this.board = JSON.parse(localStorage.getItem(`kb:board:${this.id}`) ?? 'null'); } catch { /* no saved board */ }
      try { for (const b of saved.balls) this.apply(b); this.resumedFrom = this.lastSeq; } catch { this.reset(0); }
      this.changed();
    }
    void this.connect();
  }
  stop() {
    this.stopped = true;
    clearInterval(this.clock);
    clearTimeout(this.timer);
    removeEventListener('online', this.wake);
    removeEventListener('offline', this.sleep);
    document.removeEventListener('visibilitychange', this.wake);
    this.ws?.close();
  }
  private wake = () => {
    if (document.visibilityState === 'hidden' || !navigator.onLine || this.ws || this.stopped) return;
    clearTimeout(this.timer);
    this.attempt = 0;
    void this.connect();
  };
  private sleep = () => { this.ws?.close(); this.drop(); };
  retry = () => { this.wake(); };

  private reset(seq: number) { this.state = null; this.balls = []; this.lines.clear(); this.lastSeq = seq; this.resumedFrom = null; }

  private connecting = false;
  private async connect() {
    if (this.connecting || this.ws || this.stopped) return;
    this.connecting = true;
    try {
      // The page asks for this before the scripts arrive, which saves a slow phone one round trip.
      const early = (window as { kbMatch?: Promise<MatchInfo | null> }).kbMatch;
      delete (window as { kbMatch?: unknown }).kbMatch;
      const ready = this.attempt ? null : await early;
      const info = ready?.id === this.id ? ready : await api<MatchInfo>(`/matches/${this.id}`);
      if (this.stopped) return;
      this.setInfo(info);
      this.failed = false;
      // Resume from the saved ball, unless the cache is far behind or from another life of the server.
      if (!this.lastSeq || this.lastSeq > info.lastSeq || (info.lastSeq - this.lastSeq > 400 && this.lastSeq < info.editionStartSeq)) {
        await cache.clear(this.id).catch(() => undefined);
        this.reset(Math.max(0, info.editionStartSeq - 1));
      }
      this.open();
    } catch (e) {
      if ((e as { status?: number }).status === 404) { this.notFound = true; this.stopped = true; this.changed(); return; }
      this.failed = true;
      this.drop();
    } finally { this.connecting = false; }
  }
  private open() {
    const ws = new WebSocket(wsUrl(`/ws?matchId=${this.id}&since=${this.lastSeq}`));
    this.ws = ws;
    ws.onmessage = (e) => { const m = JSON.parse(e.data); this.queue = this.queue.then(() => (this.ws === ws ? this.handle(m) : undefined)).catch(() => this.recover()); };
    ws.onclose = () => { if (this.ws === ws) this.drop(); };
  }
  private drop() {
    this.ws = null;
    void this.flush();
    if (this.stopped) return;
    if (this.lastSeq && this.state) this.resumedFrom = this.lastSeq;
    this.conn = navigator.onLine ? 'reconnecting' : 'offline';
    clearTimeout(this.timer);
    // Random delays stop every fan from reconnecting in the same instant.
    if (navigator.onLine) this.timer = setTimeout(() => void this.connect(), 250 + Math.random() * Math.min(10_000, 500 * 2 ** this.attempt++));
    this.changed();
  }
  /** A ball that will not apply means the local copy is wrong. Start this match again from the server. */
  private async recover() {
    await cache.clear(this.id).catch(() => undefined);
    this.reset(0);
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.drop();
  }

  private async handle(m: any) {
    switch (m.type) {
      case 'hello':
        this.attempt = 0;
        this.lastBallAt = Date.now();
        this.tellRoom();
        this.target = m.highWatermark;
        this.watching = Math.max(1, m.watching);
        this.behind = Math.max(0, m.highWatermark - this.lastSeq);
        this.conn = this.behind ? 'catching' : 'live';
        if (!this.behind) this.caughtUp();
        break;
      case 'ball': await this.ball(m); break;
      case 'commentary': this.lines.set(m.ballSeq, { text: m.text, source: m.source }); break;
      case 'over_state': this.overState(m); break;
      case 'leaderboard': this.leaders(m.leaderboard); break;
      case 'chat': if ((m.room ?? 'all') === this.room) this.chat = [...(this.chat ?? []).filter((c) => c.id !== m.id), m].slice(-200); break;
      case 'chat_removed': this.chat = this.chat?.filter((c) => c.id !== m.id) ?? null; break;
      case 'chat_reaction': this.chat = this.chat?.map((c) => (c.id === m.id ? { ...c, reactions: m.reactions } : c)) ?? null; break;
      case 'innings_summary': this.summaries = [...this.summaries.filter((s) => s.innings !== m.innings || s.edition !== m.edition), m]; break;
      case 'edition_start': this.board = []; this.me = null; this.mine = []; break;
      case 'match_status': if (this.info) this.info = { ...this.info, status: m.status }; break;
      case 'presence': this.watching = m.watching; break;
    }
    this.changed();
  }
  private apply(b: BallMessage) {
    const fresh = !this.state || this.state.edition !== b.edition;
    if (fresh) {
      if (this.state?.complete && this.info) this.lastResult = resultOf(this.state, [this.info.teams[0].name, this.info.teams[1].name]);
      this.state = newMatch(b.edition, b.oversLimit, this.lineups);
      this.balls = [];
      this.summaries = this.summaries.filter((s) => s.edition === b.edition);
    }
    applyMut(this.state!, b);
    this.balls = [...this.balls, b];
    if (!this.lines.has(b.seq)) this.lines.set(b.seq, b.commentary);
    this.lastSeq = b.seq;
    this.lastBallAt = Date.now();
    return fresh;
  }
  private async ball(b: BallMessage) {
    if (b.seq <= this.lastSeq) return;
    if (b.seq > this.lastSeq + 1) {
      const { balls } = await api<{ balls: BallMessage[] }>(`/matches/${this.id}/balls?since=${this.lastSeq}`);
      for (const x of balls) if (x.seq === this.lastSeq + 1) await this.take(x);
      if (b.seq <= this.lastSeq) return;
    }
    await this.take(b);
  }
  private async take(b: BallMessage) {
    if (this.apply(b)) { this.unsaved = []; this.clearFirst = true; }
    this.unsaved.push(b);
    // While catching up, hundreds of balls arrive at once. One write for all of them keeps a slow phone quick.
    if (this.conn !== 'catching') await this.flush();
    if (this.conn === 'catching') {
      this.behind = Math.max(0, this.target - this.lastSeq);
      if (!this.behind) { this.conn = 'live'; await this.flush(); this.caughtUp(); }
    }
  }
  private unsaved: BallMessage[] = [];
  private clearFirst = false;
  private async flush() {
    const [balls, clear] = [this.unsaved, this.clearFirst];
    this.unsaved = []; this.clearFirst = false;
    if (balls.length && this.info) await cache.saveBalls(this.id, balls, this.info, clear).catch(() => undefined);
  }
  private caughtUp() {
    const from = this.resumedFrom;
    this.resumedFrom = null;
    if (from !== null && this.lastSeq > from) {
      const count = this.lastSeq - from;
      this.recovered = { count, at: Date.now() };
      setTimeout(() => { this.recovered = null; this.changed(); }, 6000);
      if (count > 6 && count <= 1000)
        void api<{ summary: string }>(`/matches/${this.id}/catchup`, { fromSeq: from + 1, toSeq: this.lastSeq }).then((r) => { this.catchup = { summary: r.summary, count }; this.changed(); }, () => undefined);
    }
    void this.refresh();
  }
  dismissCatchup = () => { this.catchup = null; this.changed(); };

  /** Fetches what the ball feed does not carry. Runs after every connect. */
  private async refresh() {
    const start = (this.balls[0]?.seq ?? 1) - 1;
    const quiet = <T,>(p: Promise<T>, use: (v: T) => void) => p.then((v) => { use(v); this.changed(); }, () => undefined);
    await Promise.all([
      this.chatOpen ? this.loadChat() : undefined,
      quiet(api<{ summaries: Summary[] }>(`/matches/${this.id}/summaries`), (r) => { this.summaries = r.summaries; }),
      quiet(api<{ commentary: { ballSeq: number; text: string; source: string }[] }>(`/matches/${this.id}/commentary?source=ai&since=${start}`), (r) => r.commentary.forEach((c) => this.lines.set(c.ballSeq, c))),
      quiet(api<MatchInfo>(`/matches/${this.id}`), (r) => { if (!this.over || r.lastSeq >= this.over.ballSeq) { this.setInfo(r); this.over = null; } }),
      this.loadMine(),
    ]);
  }
  private tellRoom() { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type: 'chat_room', room: this.chatOpen ? this.room : null })); }
  private async loadChat() {
    const room = this.room;
    try { const r = await api<{ messages: Chat[] }>(`/matches/${this.id}/chat?room=${room}`); if (room === this.room) { this.chat = r.messages; this.changed(); } } catch { /* it loads again after the next connect */ }
  }
  openChat() { this.chatOpen = true; this.tellRoom(); void this.loadChat(); }
  closeChat() { this.chatOpen = false; this.tellRoom(); }
  chooseRoom(room: Room) { if (room === this.room) return; this.room = room; this.chat = null; this.tellRoom(); void this.loadChat(); this.changed(); }
  noteReaction(id: number, emoji: string) {
    this.chat = this.chat?.map((c) => (c.id === id ? { ...c, mine: c.mine?.includes(emoji) ? c.mine.filter((x) => x !== emoji) : [...(c.mine ?? []), emoji] } : c)) ?? null;
    this.changed();
  }
  /** The new table arrives with the over, so only a fan outside the top twenty with a call to settle needs to ask for their own row. */
  private leaders(rows: Row[]) {
    this.board = rows;
    const me = session.get()?.user.id;
    const row = me && rows.find((r) => r.userId === me);
    if (row) this.me = row;
    else if (me && this.settledNow) void api<{ me: Row | null }>(`/matches/${this.id}/leaderboard`).then((r) => { this.me = r.me; this.changed(); }, () => undefined);
    this.settledNow = false;
    this.keepBoard();
  }
  private settledNow = false;
  private keepBoard() { try { localStorage.setItem(`kb:board:${this.id}`, JSON.stringify(this.board)); } catch { /* storage is full or blocked */ } }
  loadMine = async () => {
    try {
      const [b, p] = await Promise.all([
        api<{ leaderboard: Row[]; me: Row | null }>(`/matches/${this.id}/leaderboard`),
        session.get() ? api<{ predictions: Prediction[] }>(`/matches/${this.id}/predictions/mine`) : { predictions: [] },
      ]);
      this.board = b.leaderboard; this.me = b.me;
      this.mine = p.predictions;
      this.keepBoard();
      this.changed();
    } catch { /* the next over brings it again */ }
  };
  private overState(o: OverState) {
    if (this.over && o.ballSeq < this.over.ballSeq) return;
    this.over = o;
    // Overs that will never be bowled now.
    if (o.inningsComplete) this.mine = this.mine.map((p) => (p.innings === o.innings && p.over > o.over && p.status === 'open' ? { ...p, status: 'void' } : p));
    if (o.status !== 'scored') return;
    const pick = this.mine.find((p) => p.innings === o.innings && p.over === o.over && p.status === 'open');
    if (!pick) return;
    this.settledNow = true;
    pick.status = 'scored';
    pick.points = pick.bucket === o.bucket ? 10 : pick.bucket === '6-10' || o.bucket === '6-10' ? 3 : 0;
    say(`Over ${o.over + 1}: ${o.runs} runs. You called ${pick.bucket}, so +${pick.points} points.`, pick.points ? 'good' : 'info');
  }
  async predict(bucket: Bucket) {
    const o = this.openOver;
    if (!o) return;
    const { prediction } = await api<{ prediction: Prediction }>(`/matches/${this.id}/predictions`, { ...o, bucket });
    this.mine = [prediction, ...this.mine];
    this.changed();
  }
}

export function useMatch(id: string | null) {
  const [client, setClient] = useState<MatchClient | null>(null);
  useEffect(() => {
    if (!id) return;
    const c = new MatchClient(id);
    setClient(c);
    void c.start();
    return () => c.stop();
  }, [id]);
  useSyncExternalStore(client?.subscribe ?? noop, client?.snapshot ?? zero, zero);
  const s = session.use();
  useEffect(() => { void client?.loadMine(); }, [client, s?.user.id]);
  return client;
}
const noop = () => () => undefined;
const zero = () => 0;
