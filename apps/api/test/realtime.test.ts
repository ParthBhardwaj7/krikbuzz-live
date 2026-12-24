import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { api, boot, contiguous, listen, until, wait } from './helper';

let t: Awaited<ReturnType<typeof boot>>;
beforeAll(async () => {
  t = await boot('realtime', 2);
  // One-over innings at ten balls a second, so editions turn over many times during the test.
  await t.db.rows("UPDATE matches SET interval_ms = 100, overs_limit = 1 WHERE id = 'demo'");
});

test('fifty fans get every ball, in order, well inside a second, across editions', async () => {
  const fans = Array.from({ length: 50 }, () => listen(t.port, 'matchId=demo&since=0'));
  await until(() => fans.every((f) => f.balls().length >= 60), 15000);
  const total = Math.min(...fans.map((f) => f.balls().length));
  for (const f of fans) {
    expect(f.balls()[0]).toBe(1);
    expect(contiguous(f.balls())).toBe(true);
    expect(f.all[0].type).toBe('hello');
  }
  const live = fans.flatMap((f) => f.latency.slice(-30));
  expect(Math.max(...live)).toBeLessThan(1000);
  const balls = fans[0].all.filter((m) => m.type === 'ball');
  expect(new Set(balls.map((b) => b.edition)).size).toBeGreaterThan(1);
  // Only balls carry a top-level seq.
  expect(fans[0].all.filter((m) => 'seq' in m && m.type !== 'ball')).toHaveLength(0);
  expect(total).toBeGreaterThanOrEqual(60);
  fans.forEach((f) => f.ws.close());
});

test('a fan who drops off gets every missed ball, once', async () => {
  const a = listen(t.port, 'matchId=demo');
  await until(() => a.balls().length >= 5);
  a.ws.close();
  const seen = a.balls();
  await wait(1500);
  const b = listen(t.port, `matchId=demo&since=${seen[seen.length - 1]}`);
  await until(() => b.balls().length >= 20);
  expect(b.all[0].replayCount).toBeGreaterThan(5);
  expect(contiguous([...seen, ...b.balls()])).toBe(true);
  b.ws.close();
});

test('the same ball published twice is sent once', async () => {
  const { Bus } = await import('../src/infra');
  const f = listen(t.port, 'matchId=demo');
  await until(() => f.balls().length >= 3);
  const old = f.all.find((m) => m.type === 'ball');
  await t.app.get(Bus).publish({ matchId: 'demo', type: 'ball', json: JSON.stringify(old), seq: old.seq });
  await wait(400);
  expect(contiguous(f.balls())).toBe(true);
  f.ws.close();
});

test('an instance that hears nothing from Redis recovers every ball from Postgres', async () => {
  const { Hub } = await import('../src/hub');
  const deaf = { on: () => undefined } as any;
  const hub = new Hub(t.db, deaf, t.redis);
  const server = createServer();
  await new Promise<void>((r) => server.listen(0, r));
  await hub.start(server);
  const f = listen((server.address() as AddressInfo).port, 'matchId=demo&since=0');
  await until(() => f.balls().length > 0);
  const before = f.balls().length;
  await until(() => f.balls().length > before + 15, 10000);
  expect(f.balls()[0]).toBe(1);
  expect(contiguous(f.balls())).toBe(true);
  await hub.onModuleDestroy();
  server.close();
});

test('bad connections are refused with a reason', async () => {
  const a = listen(t.port, 'matchId=nope'), b = listen(t.port, 'matchId=demo&since=abc');
  await until(() => a.closed && b.closed);
  expect([a.closed, b.closed]).toEqual([4404, 4400]);
});

test('GET /balls returns every ball after since, and only one commentary line exists per ball', async () => {
  const all = (await api(t.url, 'GET', '/api/matches/demo/balls?since=0')).body.balls;
  expect(contiguous(all.map((b: any) => b.seq))).toBe(true);
  const some = (await api(t.url, 'GET', '/api/matches/demo/balls?since=10')).body.balls;
  expect(some[0].seq).toBe(11);
  expect((await api(t.url, 'GET', '/api/matches/demo/balls?since=-1')).status).toBe(400);
  const n = await t.db.one("SELECT count(*)::int AS balls, (SELECT count(*)::int FROM commentary WHERE match_id = 'demo') AS lines FROM balls WHERE match_id = 'demo'");
  expect(Math.abs(n!.balls - n!.lines)).toBeLessThanOrEqual(0);
});

test('a restart does not wait for connected fans, and tells them to come back', async () => {
  const f = listen(t.port, 'matchId=demo');
  await until(() => f.balls().length > 0);
  const started = Date.now();
  await t.app.close();
  expect(Date.now() - started).toBeLessThan(4000);
  await until(() => f.closed);
  expect(f.closed).toBe(1012);
});
