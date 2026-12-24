import { bucketOf, pointsFor, Bucket } from '@krikbuzz/cricket';
import { api, boot, fan, until, wait } from './helper';

let t: Awaited<ReturnType<typeof boot>>;
let engine: import('../src/simulator').MatchEngine;
let users: Awaited<ReturnType<typeof fan>>[];
const match = () => t.db.one("SELECT * FROM matches WHERE id = 'demo'");
const call = (u: { token: string }, innings: number, over: number, bucket: Bucket = '6-10') => api(t.url, 'POST', '/api/matches/demo/predictions', { innings, over, bucket }, u.token);
const open = async () => { const k = (await match()).open_over_key; return k === null ? null : { innings: Math.floor(k / 100), over: k % 100 }; };

beforeAll(async () => {
  t = await boot('predictions', 1, { SIMULATOR: 'off' });
  const { MatchEngine } = await import('../src/simulator');
  engine = new MatchEngine('demo', t.db);
  users = await Promise.all(Array.from({ length: 10 }, (_, i) => fan(t.url, `Fan ${i}`)));
});
afterAll(() => t.app.close());

test('accepted before the first ball, refused after it', async () => {
  expect((await call(users[0], 1, 0)).status).toBe(201);
  await engine.tick();
  const late = await call(users[1], 1, 0);
  expect([late.status, late.body.error.code]).toEqual([409, 'OVER_LOCKED']);
  expect(await open()).toEqual({ innings: 1, over: 1 });
  expect((await call(users[1], 1, 7)).status).toBe(400);
  expect((await call(users[1], 1, 1, '12' as Bucket)).status).toBe(400);
});

test('twenty identical requests give one prediction', async () => {
  const r = await Promise.all(Array.from({ length: 20 }, () => call(users[2], 1, 1)));
  expect(r.filter((x) => x.status === 201)).toHaveLength(1);
  expect(r.filter((x) => x.status === 409 && x.body.error.code === 'DUPLICATE_PREDICTION')).toHaveLength(19);
});

test('a prediction waits for a ball that is being saved, then is refused', async () => {
  const o = (await open())!;
  const c = await t.db.pool.connect();
  await c.query('BEGIN');
  await c.query("UPDATE matches SET locked_through_key = $1, open_over_key = $1 + 1 WHERE id = 'demo'", [o.innings * 100 + o.over]);
  let done = false;
  const pending = call(users[3], o.innings, o.over).then((r) => { done = true; return r; });
  await wait(300);
  expect(done).toBe(false);
  await c.query('COMMIT');
  c.release();
  expect((await pending).body.error.code).toBe('OVER_LOCKED');
  await t.db.rows("UPDATE matches SET locked_through_key = $1 - 1, open_over_key = $1 WHERE id = 'demo'", [o.innings * 100 + o.over]);
});

test('racing the first ball for two whole matches: every accepted call is settled once, correctly', async () => {
  let accepted = 0, refused = 0;
  const editions = (await match()).edition + 2;
  while ((await match()).edition < editions) {
    const o = await open();
    const rowsBefore = (await match()).last_seq;
    if (o) {
      const tries = users.map(async (u, i) => { await wait(i % 4); return call(u, o.innings, o.over, (['0-5', '6-10', '11+'] as const)[i % 3]); });
      const [, ...results] = await Promise.all([engine.tick(), ...tries]);
      for (const r of results) {
        if (r.status === 201) accepted++;
        else { expect(r.status).toBe(409); refused++; }
      }
      expect((await match()).last_seq).toBe(rowsBefore + 1);
    }
    for (let i = 0; i < 2; i++) await engine.tick();
  }
  expect(accepted).toBeGreaterThan(50);
  expect(refused).toBeGreaterThan(50);
  // Nothing accepted may be left behind, and every point must follow from the runs in the balls table.
  const rows = await t.db.rows(`SELECT p.*, (SELECT sum(runs_bat + wide_runs + no_ball_runs + byes + leg_byes + penalty_runs)::int FROM balls b
      WHERE b.match_id = p.match_id AND b.edition = p.edition AND b.innings = p.innings AND b.over = p.over) AS runs FROM predictions p WHERE edition < $1`, [editions]);
  for (const p of rows) {
    if (p.runs === null) expect([p.status, p.points]).toEqual(['void', 0]);
    else expect([p.status, p.points]).toEqual(['scored', pointsFor(p.bucket, bucketOf(p.runs))]);
  }
  const bad = await t.db.one(`SELECT count(*)::int AS n FROM predictions p WHERE status = 'scored' AND NOT EXISTS (SELECT 1 FROM over_results o WHERE (o.edition, o.innings, o.over) = (p.edition, p.innings, p.over))`);
  expect(bad!.n).toBe(0);
});

test('an over cut short is scored on its real runs, and overs never bowled are void', async () => {
  // Bowl wickets until the innings ends early, with a call open for the next over.
  for (;;) {
    const m = await match();
    if (m.score?.innings === 1 && m.score.wickets === 9 && m.locked_through_key % 100 < 19) break;
    await t.db.rows("UPDATE matches SET inject = 'wicket' WHERE id = 'demo'");
    await engine.tick();
  }
  while (!(await open()) ) await engine.tick();
  const o = (await open())!;
  const early = await call(users[5], o.innings, o.over);
  for (let last = await match(); last.score.wickets < 10; last = await match()) { await t.db.rows("UPDATE matches SET inject = 'wicket' WHERE id = 'demo'"); await engine.tick(); }
  const m = await match();
  expect(m.open_over_key).toBe(200);
  if (early.status === 201 && o.over > m.locked_through_key % 100)
    expect((await t.db.one('SELECT status, points FROM predictions WHERE id = $1', [early.body.prediction.id]))).toEqual({ status: 'void', points: 0 });
  const short = await t.db.one("SELECT runs FROM over_results WHERE edition = $1 AND innings = 1 AND over = $2", [m.edition, m.locked_through_key % 100]);
  const real = await t.db.one("SELECT sum(runs_bat + wide_runs + no_ball_runs + byes + leg_byes)::int AS runs FROM balls WHERE match_id = 'demo' AND edition = $1 AND innings = 1 AND over = $2", [m.edition, m.locked_through_key % 100]);
  expect(short).toEqual(real);
  expect((await call(users[6], 2, 0)).status).toBe(201);
});

test('the leaderboard adds up and shows my own row', async () => {
  const r = await api(t.url, 'GET', '/api/matches/demo/leaderboard?scope=all', undefined, users[0].token);
  expect(r.body.leaderboard.length).toBeGreaterThan(5);
  const pts = r.body.leaderboard.map((x: any) => x.points);
  expect(pts).toEqual([...pts].sort((a, b) => b - a));
  expect(r.body.me.userId).toBe(users[0].user.id);
});

test('a crash between saving and publishing loses nothing: the outbox still holds the ball', async () => {
  const { Outbox } = await import('../src/simulator');
  const { Hub } = await import('../src/hub');
  const out = t.app.get(Outbox);
  await wait(450); await out.sweep(); await out.sweep(); await out.sweep(); await out.sweep(); await out.sweep(); await out.sweep(); await out.sweep(); await out.sweep(); await out.sweep(); await out.sweep(); await out.sweep(); await out.sweep(); await out.sweep(); await out.sweep(); await out.sweep();
  await engine.tick(); // saved, never published
  const seq = (await match()).last_seq;
  await wait(450);
  expect(await out.sweep()).toBeGreaterThan(0);
  const ch = (await t.app.get(Hub).channel('demo'))!;
  await until(() => ch.lastSeq === seq);
  expect((await t.db.one('SELECT count(*)::int AS n FROM outbox_events WHERE published_at IS NULL'))!.n).toBe(0);
});
